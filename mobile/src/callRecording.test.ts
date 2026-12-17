import { beforeEach, describe, expect, it, vi } from "vitest";
import * as implementation from "../../shared/communication/callRecording";
import { registerCallRecordingCases } from "../../shared/communication/callRecording.cases";

const env = vi.hoisted(() => ({
  requests: [] as { path: string; method?: string; body?: any }[],
  respond: (_path: string, _method?: string, _body?: any): any => ({}),
}));
vi.mock("./client", () => ({
  client: {
    generation: 1,
    token: "token",
    endpoint: "https://server",
    request: async (path: string, method?: string, body?: unknown) => {
      env.requests.push({ path, method, body });
      return env.respond(path, method, body);
    },
  },
}));

import {
  apiPath,
  listRecordings,
  readRecordingStatus,
  recordingPlayUri,
  withRecordingConsent,
} from "./callRecordingClient";

// The web client registers the same cases (T044 parity).
registerCallRecordingCases(it, expect, implementation);

const pending = {
  id: "rec_1",
  callId: "call-1",
  conversationId: "room",
  state: "consent_pending",
  myConsent: "pending",
  canStop: false,
  canPlay: false,
};
const refused = () => Object.assign(new Error("Consent first."), { status: 409, code: "recording_consent_required" });

beforeEach(() => {
  env.requests = [];
  env.respond = () => ({});
});

describe("recording routes on the native client", () => {
  it("drops the /api prefix the native client adds itself and plays through the authorized route", () => {
    expect(apiPath(implementation.recordingPaths.status("c", "call-1"))).toBe("/companies/c/calls/call-1/recording");
    expect(recordingPlayUri("c", "rec 1")).toBe("https://server/api/companies/c/recordings/rec%201/play");
  });

  it("reads the status of older or partial responses as nothing to show", () => {
    expect(readRecordingStatus(undefined)).toEqual({ recording: null, canRecord: false, available: false });
    expect(readRecordingStatus({ calls: [] })).toEqual({ recording: null, canRecord: false, available: false });
    expect(readRecordingStatus({ recording: pending, canRecord: true, available: true })).toMatchObject({
      recording: { id: "rec_1", state: "consent_pending" },
      canRecord: true,
      available: true,
    });
  });

  it("lists only well-formed recordings", async () => {
    env.respond = () => ({ recordings: [{ id: "r1", state: "ready", canPlay: true }, { id: 3 }] });
    expect(await listRecordings("c", "room")).toMatchObject([{ id: "r1", canPlay: true }]);
    expect(env.requests[0].path).toBe("/companies/c/conversations/room/recordings");
    env.respond = () => ({});
    expect(await listRecordings("c", "room")).toEqual([]);
  });
});

describe("joining a call that is being recorded", () => {
  it("joins at once when no consent is needed", async () => {
    const ask = vi.fn();
    expect(await withRecordingConsent("c", "call-1", async () => "joined", ask)).toBe("joined");
    expect(ask).not.toHaveBeenCalled();
    expect(env.requests).toEqual([]);
  });

  it("asks, records consent and retries the token once", async () => {
    let attempts = 0;
    env.respond = (path) => (path.endsWith("/recording") ? { recording: pending, canRecord: false, available: true } : { recording: { ...pending, myConsent: "granted" } });
    const ask = vi.fn(async () => "granted" as const);
    const joined = await withRecordingConsent("c", "call-1", async () => {
      if (++attempts === 1) throw refused();
      return "joined";
    }, ask);
    expect(joined).toBe("joined");
    expect(attempts).toBe(2);
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ recording: expect.objectContaining({ id: "rec_1" }) }));
    expect(env.requests).toEqual([
      { path: "/companies/c/calls/call-1/recording", method: undefined, body: undefined },
      { path: "/companies/c/calls/call-1/recording/consent", method: "POST", body: { recordingId: "rec_1", decision: "granted" } },
    ]);
  });

  it("stays out after a decline, records the decline and says why", async () => {
    let attempts = 0;
    env.respond = (path) => (path.endsWith("/recording") ? { recording: pending } : {});
    await expect(
      withRecordingConsent("c", "call-1", async () => {
        attempts++;
        throw refused();
      }, async () => "declined"),
    ).rejects.toThrow(/cannot join this call while it is being recorded/);
    expect(attempts).toBe(1);
    expect(env.requests.at(-1)).toEqual({
      path: "/companies/c/calls/call-1/recording/consent",
      method: "POST",
      body: { recordingId: "rec_1", decision: "declined" },
    });
  });

  it("does not record a decision when the prompt is dismissed", async () => {
    env.respond = () => ({ recording: pending });
    await expect(withRecordingConsent("c", "call-1", async () => { throw refused(); }, async () => "dismissed")).rejects.toThrow(/did not join/);
    expect(env.requests.map((r) => r.method ?? "GET")).toEqual(["GET"]);
  });

  it("retries without asking when the recording no longer needs this person's consent", async () => {
    let attempts = 0;
    env.respond = () => ({ recording: null });
    const ask = vi.fn();
    expect(await withRecordingConsent("c", "call-1", async () => {
      if (++attempts === 1) throw refused();
      return "joined";
    }, ask)).toBe("joined");
    expect(ask).not.toHaveBeenCalled();
  });

  it("retries only once and passes other failures through untouched", async () => {
    env.respond = () => ({ recording: pending });
    let attempts = 0;
    await expect(withRecordingConsent("c", "call-1", async () => {
      attempts++;
      throw refused();
    }, async () => "granted")).rejects.toMatchObject({ code: "recording_consent_required" });
    expect(attempts).toBe(2);
    env.requests = [];
    const gone = Object.assign(new Error("gone"), { code: "call_ended" });
    await expect(withRecordingConsent("c", "call-1", async () => { throw gone; }, async () => "granted")).rejects.toBe(gone);
    expect(env.requests).toEqual([]);
  });

  it("explains the refusal when this path cannot ask", async () => {
    await expect(withRecordingConsent("c", "call-1", async () => { throw refused(); })).rejects.toMatchObject({
      code: "recording_consent_required",
      message: expect.stringMatching(/being recorded/),
    });
    expect(env.requests).toEqual([]);
  });
});
