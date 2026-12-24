import { describe, expect, it } from "vitest";
import {
  CX_ENDED,
  answerFailureMessage,
  answerFailureReason,
  cancelEndReason,
  decideFromCallView,
  decideFromError,
  parseInvitation,
} from "./iosCallKitPolicy";

const ring = {
  callId: "call_1",
  companyId: "co_1",
  conversationId: "cv_1",
  deviceId: "dev_phone",
  kind: "video",
  callerName: "  Alice  ",
  expiresAt: 1_000_000,
};

describe("parseInvitation", () => {
  it("accepts the VoIP ring payload and bounds the caller name", () => {
    expect(parseInvitation(ring)).toEqual({ ...ring, callerName: "Alice" });
    expect(parseInvitation({ ...ring, callerName: "x".repeat(200) })?.callerName).toHaveLength(64);
    expect(parseInvitation({ ...ring, callerName: "" })?.callerName).toBe("Workplace call");
    expect(parseInvitation({ ...ring, kind: "screen" })?.kind).toBe("audio");
  });

  it("keeps the group name of a group call, and has none between two people (M10-T10)", () => {
    expect(parseInvitation({ ...ring, groupName: " Phoenix Tower " })).toMatchObject({ callerName: "Alice", groupName: "Phoenix Tower" });
    expect(parseInvitation({ ...ring, groupName: "x".repeat(200) })?.groupName).toHaveLength(64);
    for (const groupName of ["", "  ", 4, undefined]) expect(parseInvitation({ ...ring, groupName })).not.toHaveProperty("groupName");
  });

  it("rejects anything that is not opaque ids and a ring expiry", () => {
    for (const bad of [
      null,
      "ring",
      { ...ring, callId: "../x" },
      { ...ring, companyId: "" },
      { ...ring, deviceId: undefined },
      { ...ring, expiresAt: "soon" },
      { ...ring, expiresAt: 0 },
    ])
      expect(parseInvitation(bad)).toBeNull();
  });
});

describe("report then revalidate (T031.02)", () => {
  const view = (phase: string, self?: Record<string, unknown>, others: Record<string, unknown>[] = []) => ({
    call: { id: "call_1", phase },
    participants: [...others, ...(self ? [self] : [])],
  });
  const mine = (state: string, deviceId = "") => ({ userId: "bob", state, deviceId, reservationId: deviceId ? "rsv_1" : "" });
  const decide = (v: ReturnType<typeof view>, now = 10) => decideFromCallView(v, "dev_phone", now, 100);

  it("keeps ringing while the invitation is live", () => {
    expect(decide(view("ringing"))).toEqual({ action: "keep" });
    expect(decide(view("ringing", mine("invited")))).toEqual({ action: "keep" });
    // Someone else in a group answered: this person is still invited.
    expect(decide(view("connecting", mine("ringing"), [{ userId: "carol", state: "media_active" }]))).toEqual({ action: "keep" });
  });

  it("ends a call answered on another device as answered elsewhere", () => {
    expect(decide(view("connecting", mine("accepted", "dev_web")))).toMatchObject({ action: "end", reason: CX_ENDED.answeredElsewhere });
    expect(decide(view("active", mine("media_active", "dev_web")))).toMatchObject({ action: "end", reason: CX_ENDED.answeredElsewhere });
    // This device holds the reservation: not ended.
    expect(decide(view("connecting", mine("accepted", "dev_phone")))).toEqual({ action: "keep" });
  });

  it("maps cancelled, ended, failed, declined and missed calls to CallKit reasons", () => {
    expect(decide(view("cancelled"))).toMatchObject({ action: "end", reason: CX_ENDED.remoteEnded });
    expect(decide(view("ended"))).toMatchObject({ action: "end", reason: CX_ENDED.remoteEnded });
    expect(decide(view("failed"))).toMatchObject({ action: "end", reason: CX_ENDED.remoteEnded });
    expect(decide(view("missed"))).toMatchObject({ action: "end", reason: CX_ENDED.unanswered });
    expect(decide(view("declined", mine("declined")))).toMatchObject({ action: "end", reason: CX_ENDED.declinedElsewhere });
    expect(decide(view("declined", mine("invited")))).toMatchObject({ action: "end", reason: CX_ENDED.remoteEnded });
    // A group decline on another device leaves the call ringing for others.
    expect(decide(view("ringing", mine("declined")))).toMatchObject({ action: "end", reason: CX_ENDED.declinedElsewhere });
    expect(decide(view("ringing", mine("missed")))).toMatchObject({ action: "end", reason: CX_ENDED.unanswered });
    expect(decide(view("ringing", mine("left")))).toMatchObject({ action: "end", reason: CX_ENDED.remoteEnded });
  });

  it("derives the phase of a call written before T028", () => {
    expect(decideFromCallView({ call: { state: "ended" } }, "dev_phone", 10, 100)).toMatchObject({ action: "end", reason: CX_ENDED.remoteEnded });
    expect(decideFromCallView({ call: { state: "missed" } }, "dev_phone", 10, 100)).toMatchObject({ action: "end", reason: CX_ENDED.unanswered });
    expect(decideFromCallView({ call: { state: "active" } }, "dev_phone", 10, 100)).toEqual({ action: "keep" });
  });

  it("ends an expired ring as unanswered", () => {
    expect(decide(view("ringing", mine("invited")), 100)).toMatchObject({ action: "end", reason: CX_ENDED.unanswered });
  });

  it("ends at once when the server says the call is gone, retries on transient errors", () => {
    expect(decideFromError({ status: 401, code: "unauthenticated" })).toMatchObject({ action: "end", reason: CX_ENDED.failed });
    expect(decideFromError({ status: 404, code: "not_found" })).toMatchObject({ action: "end", reason: CX_ENDED.remoteEnded });
    expect(decideFromError({ status: 403, code: "forbidden" })).toMatchObject({ action: "end", reason: CX_ENDED.remoteEnded });
    expect(decideFromError({ status: 410, code: "call_ended" })).toMatchObject({ action: "end", reason: CX_ENDED.remoteEnded });
    expect(decideFromError({ status: 410, code: "call_expired" })).toMatchObject({ action: "end", reason: CX_ENDED.unanswered });
    expect(decideFromError(new TypeError("Network request failed"))).toEqual({ action: "retry" });
    expect(decideFromError({ status: 503 })).toEqual({ action: "retry" });
  });
});

describe("cancel pushes and answer failures", () => {
  it("maps server cancel reasons", () => {
    expect(cancelEndReason("answered_elsewhere")).toBe(CX_ENDED.answeredElsewhere);
    expect(cancelEndReason("declined_elsewhere")).toBe(CX_ENDED.declinedElsewhere);
    expect(cancelEndReason("ended")).toBe(CX_ENDED.remoteEnded);
    expect(cancelEndReason("anything")).toBe(CX_ENDED.remoteEnded);
  });

  it("maps T028 answer refusals", () => {
    expect(answerFailureReason({ status: 409, code: "answered_elsewhere" })).toBe(CX_ENDED.answeredElsewhere);
    expect(answerFailureReason({ status: 410, code: "call_expired" })).toBe(CX_ENDED.unanswered);
    expect(answerFailureReason({ status: 410, code: "call_ended" })).toBe(CX_ENDED.remoteEnded);
    expect(answerFailureReason({ status: 404 })).toBe(CX_ENDED.remoteEnded);
    expect(answerFailureReason(new Error("offline"))).toBe(CX_ENDED.failed);
    expect(answerFailureMessage({ code: "answered_elsewhere" }, "Alice")).toBe("The call from Alice was answered on another device.");
    expect(answerFailureMessage({ status: 410, code: "call_ended" }, "Alice")).toBe("The call from Alice has ended.");
    expect(answerFailureMessage({ status: 410, code: "call_expired" }, "Alice")).toBe("The call from Alice has ended.");
    expect(answerFailureMessage({ status: 404 }, "Alice")).toBe("The call from Alice is no longer available.");
    expect(answerFailureMessage({ status: 401 }, "Alice")).toBe("Sign in to Workplace to answer calls.");
  });

  it("says in simple words that the internet is missing (M10-T10)", () => {
    const words = "The call from Alice could not connect. Check your internet and call back.";
    expect(answerFailureMessage(new TypeError("Network request failed"), "Alice")).toBe(words);
    expect(answerFailureMessage({ status: 0, code: "cancelled" }, "Alice")).toBe(words);
    // The server's own words stay, and nothing is empty.
    expect(answerFailureMessage(new Error("Calling is not configured."), "Alice")).toBe("Calling is not configured.");
    expect(answerFailureMessage({ status: 503 }, "Alice")).toBe("The call from Alice could not connect.");
  });
});

describe("fix round 1: unknown answer outcome", () => {
  it("treats only status 0 (cancelled, timed out, network) as unknown", async () => {
    const { outcomeUnknown } = await import("./iosCallKitPolicy");
    expect(outcomeUnknown({ status: 0, code: "cancelled" })).toBe(true);
    expect(outcomeUnknown(new TypeError("Network request failed"))).toBe(true);
    expect(outcomeUnknown({ status: 409, code: "answered_elsewhere" })).toBe(false);
    expect(outcomeUnknown({ status: 410 })).toBe(false);
    expect(outcomeUnknown({ status: 0, code: "account_changed" })).toBe(false);
  });
  it("finds this device's reservation only while the call is live", async () => {
    const { reservationHeld } = await import("./iosCallKitPolicy");
    const view = (phase: string, state: string, deviceId: string) => ({
      call: { id: "c", phase },
      participants: [{ userId: "alice", state: "media_active" }, { userId: "bob", state, deviceId, reservationId: "rsv_1" }],
    });
    expect(reservationHeld(view("connecting", "accepted", "dev"), "dev")).toBe("rsv_1");
    expect(reservationHeld(view("active", "media_active", "dev"), "dev")).toBe("rsv_1");
    expect(reservationHeld(view("connecting", "accepted", "web"), "dev")).toBe("");
    expect(reservationHeld(view("ringing", "invited", ""), "dev")).toBe("");
    expect(reservationHeld(view("ended", "left", "dev"), "dev")).toBe("");
    // No reservation id in the view: not held (never a placeholder).
    expect(reservationHeld({ call: { id: "c", phase: "connecting" }, participants: [{ userId: "bob", state: "accepted", deviceId: "dev" }] }, "dev")).toBe("");
  });
});
