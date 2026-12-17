import { afterEach, describe, expect, it } from "vitest";
import {
  decideNativeInvitation,
  dismissReasonForAnswerError,
  nativeCallMirror,
  parseNativeCallPush,
  resetNativeCalls,
  setNativeCallSurface,
  type CallStateView,
} from "../../../shared/communication/nativeCallMirror";

const invite = { type: "call_invite", v: "1", eventId: "evt_1", companyId: "co_1", callId: "call_1", kind: "video", expiresAt: "1800000000000" };

describe("parseNativeCallPush", () => {
  it("accepts exactly a version 1 invitation and ring stop", () => {
    expect(parseNativeCallPush(invite)).toEqual({ type: "call_invite", eventId: "evt_1", companyId: "co_1", callId: "call_1", kind: "video", expiresAt: 1800000000000 });
    expect(parseNativeCallPush({ type: "call_cancel", v: "1", companyId: "co_1", callId: "call_1", reason: "answered_elsewhere" })).toEqual({
      type: "call_cancel",
      companyId: "co_1",
      callId: "call_1",
      reason: "answered_elsewhere",
    });
  });

  it("rejects extra content, unknown versions, kinds, reasons and malformed ids", () => {
    for (const bad of [
      { ...invite, title: "Incoming call from Alice" },
      { ...invite, callerName: "Alice" },
      { ...invite, v: "2" },
      { ...invite, kind: "screen" },
      { ...invite, callId: "../calls" },
      { ...invite, expiresAt: "soon" },
      { type: "call_cancel", v: "1", companyId: "co_1", callId: "call_1", reason: "signed_out" },
      { type: "call_cancel", v: "1", companyId: "co_1", callId: "call_1" },
      { type: "message", v: "1", companyId: "co_1", callId: "call_1" },
      null,
      "call_invite",
    ])
      expect(parseNativeCallPush(bad)).toBeNull();
  });
});

const state = (phase: string, participants: CallStateView["participants"] = []): CallStateView => ({
  call: { id: "call_1", state: phase === "ended" || phase === "cancelled" || phase === "declined" ? "ended" : phase === "missed" ? "missed" : "active", phase },
  participants,
});
const base = { callId: "call_1", userId: "bob", deviceId: "dev_phone", now: 1000, expiresAt: 60000 };

describe("decideNativeInvitation (mirrors T028)", () => {
  it("rings with the server's display only while the person's incoming list has the call", () => {
    expect(
      decideNativeInvitation({ ...base, incoming: [{ id: "call_1", kind: "video", callerName: "Alice", conversationName: "Board" }], state: null }),
    ).toEqual({ type: "ring", display: { callerName: "Alice", conversationName: "Board", kind: "video" } });
  });

  it("dismisses with the reason the lifecycle gives", () => {
    const cases: Array<[CallStateView, string]> = [
      [state("cancelled"), "cancelled"],
      [state("missed"), "missed"],
      [state("declined"), "declined"],
      [state("ended"), "ended"],
      [state("failed"), "ended"],
      [state("connecting", [{ userId: "bob", state: "accepted", deviceId: "dev_web" }]), "answered_elsewhere"],
      [state("active", [{ userId: "bob", state: "media_active", deviceId: "dev_web" }]), "answered_elsewhere"],
      [state("ringing", [{ userId: "bob", state: "declined" }]), "declined"],
      [state("ringing", [{ userId: "bob", state: "missed" }]), "missed"],
      [state("active", [{ userId: "bob", state: "left" }]), "ended"],
    ];
    for (const [view, reason] of cases)
      expect([view.call.phase, decideNativeInvitation({ ...base, incoming: [], state: view })]).toEqual([view.call.phase, { type: "dismiss", reason }]);
  });

  it("keeps a call this device reserved (answered here)", () => {
    expect(decideNativeInvitation({ ...base, incoming: [], state: state("connecting", [{ userId: "bob", state: "accepted", deviceId: "dev_phone" }]) })).toEqual({
      type: "answered_here",
    });
  });

  it("dismisses a call that is gone or no longer offered to the person", () => {
    expect(decideNativeInvitation({ ...base, incoming: [], state: "gone" })).toEqual({ type: "dismiss", reason: "unavailable" });
    // Still ringing for others, but not listed for this person (removed, banned, announcement).
    expect(decideNativeInvitation({ ...base, incoming: [], state: state("ringing", [{ userId: "bob", state: "invited" }]) })).toEqual({
      type: "dismiss",
      reason: "unavailable",
    });
    expect(decideNativeInvitation({ ...base, now: 70000, incoming: [], state: state("ringing") })).toEqual({ type: "dismiss", reason: "missed" });
  });

  it("keeps the provisional ring while the server is unreachable, until the ring expires", () => {
    expect(decideNativeInvitation({ ...base, incoming: null, state: null })).toEqual({ type: "retry" });
    expect(decideNativeInvitation({ ...base, now: 60000, incoming: null, state: null })).toEqual({ type: "dismiss", reason: "expired" });
  });
});

describe("dismissReasonForAnswerError", () => {
  it("maps T028 answer errors", () => {
    expect(dismissReasonForAnswerError({ status: 409, code: "answered_elsewhere" })).toBe("answered_elsewhere");
    expect(dismissReasonForAnswerError({ status: 410, code: "call_expired" })).toBe("missed");
    expect(dismissReasonForAnswerError({ status: 410, code: "call_ended" })).toBe("ended");
    expect(dismissReasonForAnswerError({ status: 404 })).toBe("unavailable");
    expect(dismissReasonForAnswerError({ status: 500 })).toBeUndefined();
    expect(dismissReasonForAnswerError(new Error("offline"))).toBeUndefined();
  });
});

describe("native_calls scope reset", () => {
  afterEach(() => {
    setNativeCallSurface(undefined);
    resetNativeCalls("logout");
  });
  const surface = () => {
    const log: string[] = [];
    setNativeCallSurface({
      reset: (reason) => void log.push(`reset:${reason}`),
      dismissRinging: (reason) => void log.push(`ringing:${reason}`),
    });
    return log;
  };
  it("keeps native calls on a company switch and ends everything on sign-out", () => {
    const log = surface();
    nativeCallMirror.set({ callId: "call_1", companyId: "co_1", state: "ringing" });
    resetNativeCalls("company_switch");
    expect(nativeCallMirror.size()).toBe(1);
    expect(log).toEqual([]);
    nativeCallMirror.set({ callId: "call_2", companyId: "co_1", state: "active" });
    resetNativeCalls("logout");
    expect(nativeCallMirror.size()).toBe(0);
    expect(log).toEqual(["reset:signed_out"]);
  });
  it("fix round 1 (C1): a denial stops ringing but never disarms or tears down the active call", () => {
    const log = surface();
    nativeCallMirror.set({ callId: "ring_1", companyId: "co_1", state: "ringing" });
    nativeCallMirror.set({ callId: "prov_1", companyId: "co_2", state: "provisional" });
    nativeCallMirror.set({ callId: "answer_1", companyId: "co_1", state: "answering" });
    nativeCallMirror.set({ callId: "active_1", companyId: "co_1", state: "active" });
    resetNativeCalls("denied");
    // No sign-out reset (that would disarm until the next sign-in and end Telecom under LiveKit).
    expect(log).toEqual(["ringing:unavailable"]);
    expect(nativeCallMirror.get("ring_1")).toBeUndefined();
    expect(nativeCallMirror.get("prov_1")).toBeUndefined();
    expect(nativeCallMirror.get("answer_1")?.state).toBe("answering");
    expect(nativeCallMirror.get("active_1")?.state).toBe("active");
    // Repeated denials stay non-destructive.
    resetNativeCalls("denied");
    expect(log).toEqual(["ringing:unavailable", "ringing:unavailable"]);
    expect(nativeCallMirror.size()).toBe(2);
  });
});
