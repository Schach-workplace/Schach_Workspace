// @vitest-environment happy-dom
// M9-T09.1, C-MEET-05: check, ask, wait, join, move from another device. The first group are the cases of the old
// MeetingPrejoinSheet.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeApiError } from "../../../client";
import type { JoinCheck } from "./deviceCheck";
import { useJoinMeeting, type JoinMeetingOptions } from "./useJoinMeeting";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  answer: vi.fn(),
  setCall: vi.fn(),
  call: null as unknown,
}));
vi.mock("../../../client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: env.request, token: "t", endpoint: "e" } };
});
vi.mock("../../../CallRuntime", () => ({ supportsNativeCalls: () => true, answerNativeCall: env.answer }));
vi.mock("../../../prejoinDevices", () => ({ nativePrejoinDevices: vi.fn() }));
vi.mock("expo-audio", () => ({ getRecordingPermissionsAsync: vi.fn() }));
vi.mock("expo-camera", () => ({ Camera: {} }));
vi.mock("../../shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    company: "co",
    device: "phone",
    policyEpoch: 1,
    session: { user: { id: "me" } },
    call: env.call,
    setCall: env.setCall,
  }),
}));

const NOW = new Date("2026-12-24T10:00:00Z");
const view = (state: string, you: Record<string, unknown> = {}, lobby: Record<string, unknown> = {}) => ({
  lobby: { occurrenceId: "o", locked: false, lobbyMode: "everyone", capacity: 4, seatsTaken: 1, version: 1, canManage: false, ...lobby },
  you: { state, canRequest: true, ...you },
  entries: [],
  pollAfterMs: 3000,
});
const fine: JoinCheck = { ok: true, blocking: "", audioOnly: false, warning: "" };
const refusal = (code: string, status = 409) => new NativeApiError(status, code, code);

let answer: (path: string) => unknown;
let found: JoinCheck;
const devices = { check: vi.fn(async () => found), release: vi.fn() };
const releasePreview = vi.fn(async () => true);
const onJoined = vi.fn();
const onClose = vi.fn();
const calls = (end: string) => env.request.mock.calls.filter(([path]) => String(path).endsWith(end));

let join: ReturnType<typeof useJoinMeeting>;
let root: Root;
let open: boolean;
function Probe(props: Partial<JoinMeetingOptions>) {
  const state = useJoinMeeting({
    company: "co",
    meetingId: "m",
    occurrenceId: "o",
    conversationId: "room",
    onJoined,
    onClose,
    releasePreview,
    devices,
    ...props,
  });
  useLayoutEffect(() => {
    join = state;
  });
  return null;
}
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
// One step can start the next one, so the page settles twice
const run = async (action: () => unknown) => {
  await act(async () => {
    action();
    await vi.advanceTimersByTimeAsync(0);
  });
  await pass(0);
};
const render = (props: Partial<JoinMeetingOptions> = {}) => run(() => root.render(createElement(Probe, props)));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: NOW });
  vi.clearAllMocks();
  env.call = null;
  found = fine;
  answer = () => view("none");
  env.request.mockImplementation(async (path: string) => answer(path));
  env.answer.mockResolvedValue({ call: { id: "c1" } });
  root = createRoot(document.createElement("div"));
  open = true;
});
afterEach(async () => {
  if (open) await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("as before", () => {
  it("waits, and starts only once the host let the person in", async () => {
    let state = "none";
    answer = (path) => {
      if (path.endsWith("/join")) state = "waiting";
      if (path.endsWith("/start")) return { callId: "c1" };
      return view(state);
    };
    await render();
    await run(() => join.join());
    expect(join.waiting).toBe(true);
    expect(calls("/start")).toHaveLength(0);
    state = "admitted";
    await pass(3000);
    expect(env.setCall).toHaveBeenCalledWith({ call: { id: "c1" } });
    expect(onJoined).toHaveBeenCalledWith("room");
    expect(devices.release).toHaveBeenCalled();
  });

  it("joins a video meeting without the own camera", async () => {
    answer = (path) => (path.endsWith("/start") ? { callId: "c1" } : view("admitted"));
    await render();
    await run(() => join.setCamera(false));
    await run(() => join.join());
    expect(env.request).toHaveBeenCalledWith("/companies/co/meetings/m/start", "POST", { occurrenceId: "o", callKind: "video" });
    expect(env.answer).toHaveBeenCalledWith(
      "co", "phone", "c1", "video", expect.objectContaining({ audioOnly: true }), expect.any(Function), expect.any(Function), "token",
    );
  });

  it("joins an audio meeting with the microphone off", async () => {
    answer = (path) => (path.endsWith("/start") ? { callId: "c1" } : view("admitted"));
    await render({ roomKind: "audio" });
    expect(devices.check).toHaveBeenCalledWith("audio");
    await run(() => join.setMuted(true));
    await run(() => join.join());
    expect(env.answer.mock.calls[0][3]).toBe("audio");
    expect(env.answer.mock.calls[0][4]).toMatchObject({ startMuted: true });
  });

  it("gives the devices back and stops when the meeting ends", async () => {
    let over = false;
    answer = () => (over ? { ...view("waiting", { canRequest: false, endReason: "ended" }), pollAfterMs: 0 } : view("waiting"));
    await render();
    over = true;
    await pass(3000);
    expect(join.ended).toBe("This meeting has ended.");
    expect(releasePreview).toHaveBeenCalled();
    const asked = env.request.mock.calls.length;
    await pass(10_000);
    expect(env.request).toHaveBeenCalledTimes(asked);
  });

  it("takes the request back before the page closes, also while it is on its way", async () => {
    let receive: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      receive = resolve;
    });
    answer = (path) => (path.endsWith("/join") ? pending : view(path.endsWith("/leave") ? "left" : "none"));
    await render();
    await run(() => join.join());
    await run(() => join.close());
    expect(onClose).not.toHaveBeenCalled();
    await run(() => receive(view("waiting")));
    expect(calls("/leave")).toHaveLength(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(env.answer).not.toHaveBeenCalled();
  });

  it("takes the request back when the page goes away", async () => {
    answer = () => view("waiting");
    await render();
    await act(async () => root.unmount());
    open = false;
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("/leave")).toHaveLength(1);
  });

  it("reads the meeting again after an error", async () => {
    answer = () => {
      throw refusal("unavailable", 503);
    };
    await render();
    expect(join.accessError).toBe("unavailable");
    answer = () => view("admitted");
    await run(() => join.retry());
    expect(join).toMatchObject({ accessError: "", direct: true });
  });
});

describe("C-MEET-05: a request that failed", () => {
  it("gives back camera and microphone, says what to do and waits for a new tap", async () => {
    let starts = 0;
    answer = (path) => {
      if (!path.endsWith("/start")) return view("admitted");
      if (++starts === 1) throw refusal("room_call_busy");
      return { callId: "c1" };
    };
    await render();
    releasePreview.mockClear();
    await run(() => join.join());
    expect(releasePreview).toHaveBeenCalled();
    expect(join).toMatchObject({
      check: null,
      checking: false,
      busy: false,
      notice: "There is already a call in this chat. Join that call, or wait until it ends.",
    });
    await pass(10_000);
    expect(starts).toBe(1);
    // One tap: a new check, then the page goes on by itself
    await run(() => join.join());
    expect(starts).toBe(2);
    expect(env.setCall).toHaveBeenCalledTimes(1);
  });

  it("gives the preview back before the call starts", async () => {
    const order: string[] = [];
    releasePreview.mockImplementationOnce(async () => {
      order.push("preview");
      return true;
    });
    answer = (path) => {
      if (!path.endsWith("/start")) return view("host");
      order.push("start");
      return { callId: "c1" };
    };
    await render();
    await run(() => join.join());
    expect(order).toEqual(["preview", "start"]);
  });
});

describe("the host decides", () => {
  it("counts 30 seconds after a no, then the person may ask again", async () => {
    let state = "waiting";
    const retryAt = new Date(NOW.getTime() + 33_000).toISOString();
    answer = (path) => {
      if (path.endsWith("/join")) state = "waiting";
      return view(state, state === "rejected" ? { retryAt } : {});
    };
    await render();
    state = "rejected";
    await pass(3000);
    expect(join).toMatchObject({ turnedAway: "rejected", retryIn: 30 });
    await run(() => join.join());
    expect(calls("/join")).toHaveLength(0);
    await pass(30_000);
    expect(join.retryIn).toBe(0);
    await run(() => join.join());
    expect(calls("/join")).toHaveLength(1);
    expect(join.waiting).toBe(true);
  });

  it("knows five requests from a request that came too soon", async () => {
    let retryAt: string | undefined = new Date(NOW.getTime() + 20_000).toISOString();
    let known = false;
    answer = (path) => {
      if (!path.endsWith("/join")) return view("rejected", known && retryAt ? { retryAt } : {});
      known = true;
      throw refusal("lobby_request_limited", 429);
    };
    await render();
    await run(() => join.join());
    expect(join).toMatchObject({ limited: false, notice: "Wait a moment, then ask again." });
    retryAt = undefined;
    await pass(20_000);
    await run(() => join.retry());
    await run(() => join.join());
    expect(join.limited).toBe(true);
  });

  it("says that the meeting is full or locked and lets the person try again", async () => {
    let code = "meeting_full";
    answer = (path) => {
      if (path.endsWith("/join")) throw refusal(code);
      return view("none");
    };
    await render();
    await run(() => join.join());
    expect(join.notice).toBe("This meeting is full. You can join when the host makes room.");
    code = "meeting_locked";
    await run(() => join.join());
    expect(join.notice).toBe("The host locked this meeting. Nobody new can join.");
    expect(join.busy).toBe(false);
  });

  it("says after two minutes that nobody answers", async () => {
    answer = () => view("waiting");
    await render();
    expect(join.longWait).toBe(false);
    await pass(121_000);
    expect(join.longWait).toBe(true);
    await run(() => join.stopWaiting());
    expect(calls("/leave")).toHaveLength(1);
  });
});

describe("blocked devices, another device, another call", () => {
  it("joins without the microphone only when the person says so", async () => {
    found = { ok: false, blocking: "Off", audioOnly: false, warning: "", microphone: "blocked" };
    answer = (path) => (path.endsWith("/start") ? { callId: "c1" } : view("admitted"));
    await render();
    await run(() => join.join());
    expect(calls("/start")).toHaveLength(0);
    await run(() => join.join({ noMicrophone: true }));
    expect(env.answer.mock.calls[0][4]).toEqual({ ok: true, blocking: "", audioOnly: false, warning: "", startMuted: true });
  });

  it("moves the call to this phone with one tap", async () => {
    answer = (path) => (path.endsWith("/start") ? { callId: "c1" } : view("admitted"));
    env.answer.mockRejectedValueOnce(refusal("answered_elsewhere"));
    await render();
    await run(() => join.join());
    expect(join).toMatchObject({ handoff: true, notice: "" });
    await run(() => join.join({ via: "handoff" }));
    expect(env.answer.mock.calls[1][7]).toBe("handoff");
    expect(calls("/start")).toHaveLength(1);
    expect(onJoined).toHaveBeenCalledTimes(1);
  });

  it("does nothing while another call runs", async () => {
    env.call = { call: { id: "other" } };
    answer = () => view("admitted");
    await render();
    expect(env.request).not.toHaveBeenCalled();
    expect(devices.check).not.toHaveBeenCalled();
    await run(() => join.leaveOtherCall());
    expect(env.setCall).toHaveBeenCalledWith(null);
    env.call = null;
    await render();
    expect(join).toMatchObject({ inCall: false, direct: true, check: fine });
  });
});
