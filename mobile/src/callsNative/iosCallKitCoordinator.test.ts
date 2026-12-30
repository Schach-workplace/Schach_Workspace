import { beforeEach, describe, expect, it, vi } from "vitest";
import { IosCallKitCoordinator, type IosCallKitApi, type IosCallKitHooks } from "./iosCallKitCoordinator";
import type { IosCallKitEventName, IosCallKitNative, IosCallKitPendingEvent } from "./iosCallKitNative";
import { CALLKIT_REVALIDATE_MS, CX_ENDED, type CallView } from "./iosCallKitPolicy";
import { iosCallKitSnapshot, resetIosCallKit, setActiveIosCallKit, setIosCallKitMode, setIosCallKitRinging } from "./iosCallKitState";

const ring = {
  callId: "call_1",
  companyId: "co_1",
  conversationId: "cv_1",
  deviceId: "dev_phone",
  kind: "audio",
  callerName: "Alice",
  expiresAt: 60_000,
  reported: true,
};

function fakeNative(pending: IosCallKitPendingEvent[] = []) {
  const listeners = new Map<string, Set<(body: Record<string, unknown>) => void>>();
  const log: string[] = [];
  let enabled = false;
  let registration: { token: string; environment: string } | null = null;
  const native = {
    log,
    setRegistration(value: typeof registration) {
      registration = value;
    },
    emit(name: IosCallKitEventName, body: Record<string, unknown>) {
      for (const listener of listeners.get(name) ?? []) listener(body);
    },
    listenerCount: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
    takePendingEvents: vi.fn(() => pending.splice(0)),
    enableVoIP: vi.fn(() => {
      enabled = true;
    }),
    isVoIPEnabled: () => enabled,
    voipRegistration: () => registration,
    reportIncomingCall: vi.fn(async (invitation: Record<string, unknown>) => {
      log.push(`report:${invitation.callId}`);
      native.emit("incomingPush", { ...invitation, reported: true, source: "app" });
    }),
    reportEnded: vi.fn((callId: string, reason: number) => void log.push(`ended:${callId}:${reason}`)),
    requestEnd: vi.fn((callId: string) => void log.push(`requestEnd:${callId}`)),
    fulfillAnswer: vi.fn((callId: string) => void log.push(`fulfill:${callId}`)),
    failAnswer: vi.fn((callId: string, reason: number) => void log.push(`fail:${callId}:${reason}`)),
    startOutgoingCall: vi.fn((callId: string) => void log.push(`outgoing:${callId}`)),
    reportOutgoingConnected: vi.fn((callId: string) => void log.push(`connected:${callId}`)),
    setMuted: vi.fn((callId: string, muted: boolean) => void log.push(`mute:${callId}:${muted}`)),
    refreshVoIP: vi.fn(() => void log.push("refreshVoIP")),
    signOut: vi.fn(() => void log.push("signOut")),
    addListener(name: IosCallKitEventName, listener: (body: Record<string, unknown>) => void) {
      let set = listeners.get(name);
      if (!set) listeners.set(name, (set = new Set()));
      set.add(listener);
      return { remove: () => void set.delete(listener) };
    },
  };
  return native;
}

function setup(options: { pending?: IosCallKitPendingEvent[]; signedIn?: boolean } = {}) {
  const native = fakeNative(options.pending);
  const log = native.log;
  const timers: Array<{ run: () => void; ms: number; cleared: boolean }> = [];
  let now = 1_000;
  const api = {
    callState: vi.fn(async (): Promise<CallView> => ({ call: { id: "call_1", phase: "ringing" }, participants: [{ userId: "bob", state: "invited", deviceId: "", reservationId: "" }] })),
    answer: vi.fn(async (): Promise<unknown> => {
      log.push("answer");
      return { participant: { reservationId: "rsv_1" } };
    }),
    decline: vi.fn(async () => void log.push("decline")),
    release: vi.fn(async (_c: string, callId: string, _d: string, reservation: string) => void log.push(`release:${callId}:${reservation}`)),
    registerVoip: vi.fn(async () => ({ enabled: true })),
    unregisterVoip: vi.fn(async () => ({})),
  } satisfies IosCallKitApi;
  const hooks = {
    signedIn: vi.fn(() => options.signedIn ?? true),
    sessionKey: vi.fn(() => "session_1"),
    prejoin: vi.fn(async () => {
      log.push("prejoin");
      return { ok: true, blocking: "", audioOnly: false, warning: "" };
    }),
    connect: vi.fn(async (invitation: { callId: string; companyId: string; deviceId: string }) => {
      log.push("connect");
      return { token: "jwt", url: "wss://lk", call: { id: invitation.callId, kind: "audio", version: 1 }, deviceId: invitation.deviceId, companyId: invitation.companyId };
    }),
    setCall: vi.fn(() => void log.push("setCall")),
    leave: vi.fn((callId: string) => void log.push(`leave:${callId}`)),
    notify: vi.fn(),
    rtcAudio: vi.fn(),
    engine: vi.fn(),
    now: () => now,
    setTimer: (run: () => void, ms: number) => {
      const timer = { run, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer: unknown) => {
      (timer as { cleared: boolean }).cleared = true;
    },
  } satisfies IosCallKitHooks;
  const coordinator = new IosCallKitCoordinator(native as unknown as IosCallKitNative, api, hooks);
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  const tick = async () => {
    const due = timers.filter((t) => !t.cleared);
    timers.length = 0;
    for (const timer of due) timer.run();
    await flush();
  };
  return { native, log, api, hooks, coordinator, timers, flush, tick, advance: (ms: number) => (now += ms) };
}

beforeEach(() => {
  setIosCallKitMode(false);
  setIosCallKitRinging(0);
  setActiveIosCallKit(undefined);
});

describe("report then revalidate (T031.02)", () => {
  it("subscribes to every event before draining what a cold launch queued", async () => {
    const t = setup({ pending: [{ name: "incomingPush", body: ring }] });
    t.coordinator.start();
    await t.flush();
    expect(t.native.listenerCount()).toBe(10);
    expect(t.native.takePendingEvents).toHaveBeenCalledTimes(1);
    expect(t.api.callState).toHaveBeenCalledWith("co_1", "call_1");
    expect(t.coordinator.phase("call_1")).toBe("ringing");
    expect(iosCallKitSnapshot().ringing).toBe(1);
    // Still live: checked again after the interval.
    expect(t.timers.map((x) => x.ms)).toEqual([CALLKIT_REVALIDATE_MS]);
  });

  it("ends a call answered on another device with answeredElsewhere", async () => {
    const t = setup();
    t.api.callState.mockResolvedValueOnce({ call: { id: "call_1", phase: "connecting" }, participants: [{ userId: "bob", state: "accepted", deviceId: "dev_web", reservationId: "rsv" }] });
    t.coordinator.start();
    t.native.emit("incomingPush", ring);
    await t.flush();
    expect(t.log).toEqual([`ended:call_1:${CX_ENDED.answeredElsewhere}`]);
    expect(t.coordinator.phase("call_1")).toBeUndefined();
    expect(iosCallKitSnapshot().ringing).toBe(0);
  });

  it("keeps ringing until a later check finds the caller cancelled", async () => {
    const t = setup();
    t.coordinator.start();
    t.native.emit("incomingPush", ring);
    await t.flush();
    expect(t.log).toEqual([]);
    t.api.callState.mockResolvedValueOnce({ call: { id: "call_1", phase: "cancelled" }, participants: [] });
    await t.tick();
    expect(t.log).toEqual([`ended:call_1:${CX_ENDED.remoteEnded}`]);
    await t.tick();
    expect(t.api.callState).toHaveBeenCalledTimes(2);
  });

  it("retries on a network error and ends on a final answer", async () => {
    const t = setup();
    t.api.callState.mockRejectedValueOnce(new TypeError("Network request failed"));
    t.coordinator.start();
    t.native.emit("incomingPush", ring);
    await t.flush();
    expect(t.log).toEqual([]);
    t.api.callState.mockRejectedValueOnce({ status: 404, code: "not_found" });
    await t.tick();
    expect(t.log).toEqual([`ended:call_1:${CX_ENDED.remoteEnded}`]);
  });

  it("ends at once without a session, and ends an unusable push as failed", async () => {
    const t = setup({ signedIn: false });
    t.coordinator.start();
    t.native.emit("incomingPush", ring);
    await t.flush();
    expect(t.api.callState).not.toHaveBeenCalled();
    expect(t.log).toEqual([`ended:call_1:${CX_ENDED.failed}`]);
    t.native.emit("incomingPush", { callId: "call_2", companyId: "../../x" });
    await t.flush();
    expect(t.log).toContain(`ended:call_2:${CX_ENDED.failed}`);
  });

  it("ends an expired ring as unanswered and stops checking", async () => {
    const t = setup();
    t.coordinator.start();
    t.native.emit("incomingPush", { ...ring, expiresAt: 3_000 });
    await t.flush();
    t.advance(5_000);
    await t.tick();
    // The server still says invited, but the ring is over locally.
    expect(t.log).toEqual([`ended:call_1:${CX_ENDED.unanswered}`]);
  });

  it("forgets a call the native side ended for a cancel push", async () => {
    const t = setup();
    t.coordinator.start();
    t.native.emit("incomingPush", ring);
    await t.flush();
    t.native.emit("cancelPush", { callId: "call_1", reason: CX_ENDED.answeredElsewhere, handled: "ended" });
    await t.tick();
    expect(t.api.callState).toHaveBeenCalledTimes(1);
    expect(t.coordinator.phase("call_1")).toBeUndefined();
  });
});

describe("answer through T028's reservation (T031.03)", () => {
  async function ringing(t: ReturnType<typeof setup>) {
    t.coordinator.start();
    t.native.emit("incomingPush", ring);
    await t.flush();
    t.log.length = 0;
  }

  it("prejoins, reserves, fulfils, then joins in the call's company", async () => {
    const t = setup();
    await ringing(t);
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.log).toEqual(["prejoin", "answer", "fulfill:call_1", "connect", "setCall"]);
    expect(t.api.answer).toHaveBeenCalledWith("co_1", "call_1", "dev_phone");
    expect(t.hooks.setCall).toHaveBeenCalledWith(expect.objectContaining({ companyId: "co_1", deviceId: "dev_phone" }));
    expect(t.coordinator.phase("call_1")).toBe("active");
    // No revalidation of an answered call.
    await t.tick();
    expect(t.api.callState).toHaveBeenCalledTimes(1);
  });

  it("a blocked prejoin never takes the reservation", async () => {
    const t = setup();
    await ringing(t);
    t.hooks.prejoin.mockResolvedValueOnce({ ok: false, blocking: "Microphone access is off for Workspace.", audioOnly: false, warning: "" });
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.api.answer).not.toHaveBeenCalled();
    expect(t.log).toEqual(["fail:call_1:" + CX_ENDED.failed]);
    expect(t.hooks.notify).toHaveBeenCalledWith("Microphone access is off for Workspace.");
  });

  it("loses the race to another device: answeredElsewhere, no join", async () => {
    const t = setup();
    await ringing(t);
    t.api.answer.mockRejectedValueOnce({ status: 409, code: "answered_elsewhere" });
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.log).toEqual(["prejoin", `fail:call_1:${CX_ENDED.answeredElsewhere}`]);
    expect(t.hooks.connect).not.toHaveBeenCalled();
    expect(t.hooks.notify).toHaveBeenCalledWith("The call from Alice was answered on another device.");
  });

  it("a late answer after the call ended is refused and never joins (no ghost join)", async () => {
    const t = setup();
    await ringing(t);
    t.api.answer.mockRejectedValueOnce({ status: 410, code: "call_ended" });
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.log).toEqual(["prejoin", `fail:call_1:${CX_ENDED.remoteEnded}`]);
    expect(t.hooks.connect).not.toHaveBeenCalled();
    expect(t.hooks.setCall).not.toHaveBeenCalled();
  });

  it("a failed join after the reservation ends CallKit as failed", async () => {
    const t = setup();
    await ringing(t);
    t.hooks.connect.mockRejectedValueOnce(new Error("Calling is not configured."));
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.log).toEqual(["prejoin", "answer", "fulfill:call_1", `ended:call_1:${CX_ENDED.failed}`, "release:call_1:rsv_1"]);
    expect(t.hooks.notify).toHaveBeenCalledWith("Calling is not configured.");
  });

  it("an answer for an unknown call fails the CallKit action", async () => {
    const t = setup();
    t.coordinator.start();
    t.native.emit("answer", { callId: "call_9" });
    await t.flush();
    expect(t.log).toEqual([`fail:call_9:${CX_ENDED.failed}`]);
  });

  it("a revalidation in flight during the answer does not end it", async () => {
    const t = setup();
    await ringing(t);
    let release: (v: CallView) => void = () => {};
    t.api.callState.mockImplementationOnce(() => new Promise<CallView>((resolve) => (release = resolve)));
    void t.tick();
    t.native.emit("answer", { callId: "call_1" });
    release({ call: { id: "call_1", phase: "connecting" }, participants: [{ userId: "bob", state: "accepted", deviceId: "dev_web" }] });
    await t.flush();
    expect(t.log).not.toContain(`ended:call_1:${CX_ENDED.answeredElsewhere}`);
    expect(t.log).toContain("fulfill:call_1");
  });
});

describe("CallKit end, mute and the app's own call", () => {
  it("declining in CallKit declines on the server; an expired ring does not", async () => {
    const t = setup();
    t.coordinator.start();
    t.native.emit("incomingPush", ring);
    t.native.emit("incomingPush", { ...ring, callId: "call_2" });
    await t.flush();
    t.native.emit("end", { callId: "call_1", phase: "ringing" });
    t.native.emit("end", { callId: "call_2", phase: "ringing", byExpiry: true });
    await t.flush();
    expect(t.api.decline).toHaveBeenCalledTimes(1);
    expect(t.api.decline).toHaveBeenCalledWith("co_1", "call_1");
  });

  it("hanging up in CallKit leaves the app's call; leaving in the app ends CallKit", async () => {
    const t = setup();
    t.coordinator.start();
    t.native.emit("incomingPush", ring);
    await t.flush();
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    t.coordinator.syncActiveCall({ id: "call_1", kind: "audio", name: "Workspace call" });
    t.native.emit("end", { callId: "call_1", phase: "active" });
    await t.flush();
    expect(t.hooks.leave).toHaveBeenCalledWith("call_1");
    // The app then clears its call: nothing more is asked of CallKit.
    t.coordinator.syncActiveCall(null);
    expect(t.native.requestEnd).not.toHaveBeenCalled();
  });

  it("registers calls the app joined itself as outgoing and ends them with the app", () => {
    const t = setup();
    t.coordinator.start();
    t.coordinator.syncActiveCall({ id: "call_5", kind: "video", name: "Workspace call" });
    expect(t.native.startOutgoingCall).toHaveBeenCalledWith("call_5", "video", "Workspace call");
    t.coordinator.mediaConnected("call_5");
    t.coordinator.mediaConnected("call_5");
    expect(t.native.reportOutgoingConnected).toHaveBeenCalledTimes(1);
    t.coordinator.syncActiveCall(null);
    expect(t.log).toEqual(["outgoing:call_5", "connected:call_5", "requestEnd:call_5"]);
  });

  it("ends only the moved call, as answered elsewhere, and never restarts it (T033)", async () => {
    const t = setup();
    t.coordinator.start();
    t.native.emit("incomingPush", ring);
    await t.flush();
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    t.coordinator.syncActiveCall({ id: "call_1", kind: "audio", name: "Workspace call" });
    t.native.emit("incomingPush", { ...ring, callId: "call_2" });
    await t.flush();
    t.log.length = 0;
    t.coordinator.movedAway("call_unknown");
    t.coordinator.movedAway("call_1");
    t.coordinator.movedAway("call_1");
    expect(t.log).toEqual([`ended:call_1:${CX_ENDED.answeredElsewhere}`]);
    expect(t.coordinator.phase("call_2")).toBe("ringing");
    // The app still shows "moved" for call_1: CallKit is not started again,
    // closing that screen asks CallKit for nothing, and nothing is released.
    t.coordinator.syncActiveCall({ id: "call_1", kind: "audio", name: "Workspace call" });
    t.coordinator.syncActiveCall(null);
    expect(t.log).toEqual([`ended:call_1:${CX_ENDED.answeredElsewhere}`]);
    expect(t.api.release).not.toHaveBeenCalled();
    expect(t.hooks.leave).not.toHaveBeenCalled();
    // Joining it again later is a new CallKit call.
    t.coordinator.syncActiveCall({ id: "call_1", kind: "audio", name: "Workspace call" });
    expect(t.log.at(-1)).toBe("outgoing:call_1");
  });

  it("mirrors mute both ways without echo loops", async () => {
    const t = setup();
    t.coordinator.start();
    t.coordinator.syncActiveCall({ id: "call_5", kind: "audio", name: "Workspace call" });
    const room = vi.fn();
    t.coordinator.onMuteRequest("call_5", room);
    t.native.emit("mute", { callId: "call_5", muted: true });
    t.native.emit("mute", { callId: "call_5", muted: true });
    expect(room).toHaveBeenCalledTimes(1);
    // The room reports the microphone it just muted: no request back.
    t.coordinator.localMuteChanged("call_5", true);
    expect(t.native.setMuted).not.toHaveBeenCalled();
    t.coordinator.localMuteChanged("call_5", false);
    expect(t.native.setMuted).toHaveBeenCalledWith("call_5", false);
  });

  it("hands the audio session to WebRTC from JavaScript only when native could not", async () => {
    const t = setup();
    t.coordinator.start();
    t.native.emit("audioActivated", { handledNatively: true });
    t.native.emit("audioActivated", { handledNatively: false });
    t.native.emit("audioDeactivated", { handledNatively: false });
    await t.flush();
    expect(t.hooks.rtcAudio.mock.calls).toEqual([[true], [false]]);
  });

  it("reports a polled ring to CallKit once and never an expired or ended one", async () => {
    const t = setup();
    t.coordinator.start();
    const invitation = { callId: "call_1", companyId: "co_1", conversationId: "cv_1", deviceId: "dev_phone", kind: "audio" as const, callerName: "Alice", expiresAt: 60_000 };
    await t.coordinator.reportLocalInvitation(invitation);
    await t.coordinator.reportLocalInvitation(invitation);
    await t.flush();
    expect(t.native.reportIncomingCall).toHaveBeenCalledTimes(1);
    await t.coordinator.reportLocalInvitation({ ...invitation, callId: "call_2", expiresAt: 10 });
    t.native.emit("end", { callId: "call_1", phase: "ringing" });
    await t.flush();
    await t.coordinator.reportLocalInvitation(invitation);
    expect(t.native.reportIncomingCall).toHaveBeenCalledTimes(1);
  });

  it("tells the iPhone that a ring is a group call, and names the caller in the app (M10-T10)", async () => {
    const t = setup();
    t.coordinator.start();
    const invitation = { callId: "call_1", companyId: "co_1", conversationId: "cv_1", deviceId: "dev_phone", kind: "video" as const, callerName: "Alice", groupName: "Group call", expiresAt: 60_000 };
    await t.coordinator.reportLocalInvitation(invitation);
    await t.flush();
    expect(t.native.reportIncomingCall).toHaveBeenCalledWith(invitation);
    t.api.answer.mockRejectedValueOnce({ status: 410, code: "call_ended" });
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.hooks.notify).toHaveBeenCalledWith("The call from Alice has ended.");
  });
});

describe("VoIP token lifecycle and sign-out (T031.01)", () => {
  it("turns PushKit on, registers the token once, re-registers a rotation", async () => {
    const t = setup();
    t.coordinator.start();
    await t.coordinator.registerVoip("dev_phone");
    expect(t.native.enableVoIP).toHaveBeenCalledTimes(1);
    expect(t.api.registerVoip).not.toHaveBeenCalled();
    t.native.setRegistration({ token: "a".repeat(64), environment: "production" });
    t.native.emit("voipToken", { token: "a".repeat(64), environment: "production" });
    await t.flush();
    expect(t.api.registerVoip).toHaveBeenCalledWith("dev_phone", "a".repeat(64), "production");
    expect(iosCallKitSnapshot().mode).toBe(true);
    await t.coordinator.registerVoip("dev_phone");
    expect(t.api.registerVoip).toHaveBeenCalledTimes(1);
    t.native.setRegistration({ token: "b".repeat(64), environment: "production" });
    t.native.emit("voipToken", { token: "b".repeat(64), environment: "production" });
    await t.flush();
    expect(t.api.registerVoip).toHaveBeenLastCalledWith("dev_phone", "b".repeat(64), "production");
  });

  it("keeps in-app ringing when the server has no VoIP credentials", async () => {
    const t = setup();
    t.native.setRegistration({ token: "a".repeat(64), environment: "sandbox" });
    t.api.registerVoip.mockRejectedValueOnce({ status: 503, code: "voip_unavailable" });
    setIosCallKitMode(true);
    t.coordinator.start();
    await t.coordinator.registerVoip("dev_phone");
    expect(iosCallKitSnapshot().mode).toBe(false);
    await t.coordinator.registerVoip("dev_phone");
    expect(t.api.registerVoip).toHaveBeenCalledTimes(2);
    expect(iosCallKitSnapshot().mode).toBe(true);
  });

  it("removes the registration when PushKit invalidates the token", async () => {
    const t = setup();
    t.native.setRegistration({ token: "a".repeat(64), environment: "production" });
    t.coordinator.start();
    await t.coordinator.registerVoip("dev_phone");
    t.native.setRegistration(null);
    t.native.emit("voipTokenInvalidated", {});
    await t.flush();
    expect(t.api.unregisterVoip).toHaveBeenCalledWith("dev_phone");
    expect(iosCallKitSnapshot().mode).toBe(false);
  });

  it("ignores a registration acknowledgement that arrives after sign-out", async () => {
    const t = setup();
    t.native.setRegistration({ token: "a".repeat(64), environment: "production" });
    let acknowledge!: (value: { enabled: boolean }) => void;
    t.api.registerVoip.mockImplementationOnce(() => new Promise((resolve) => { acknowledge = resolve; }));
    t.coordinator.start();
    const pending = t.coordinator.registerVoip("dev_phone", "bob");
    await t.flush();
    expect(t.api.registerVoip).toHaveBeenCalledTimes(1);

    t.coordinator.signOut();
    acknowledge({ enabled: true });
    await pending;
    expect(iosCallKitSnapshot().mode).toBe(false);
  });

  it("ignores an old token rejection and registers its replacement after the first write", async () => {
    const t = setup();
    const first = { token: "a".repeat(64), environment: "production" };
    const replacement = { token: "b".repeat(64), environment: "sandbox" };
    t.native.setRegistration(first);
    let reject!: (reason: unknown) => void;
    t.api.registerVoip.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    t.coordinator.start();
    const pending = t.coordinator.registerVoip("dev_phone", "bob");
    await t.flush();
    t.native.setRegistration(replacement);
    t.native.emit("voipToken", replacement);
    await t.flush();
    expect(t.api.registerVoip).toHaveBeenCalledTimes(1);

    reject({ status: 410, code: "voip_token_retired" });
    await pending;
    await t.flush();
    expect(t.native.refreshVoIP).not.toHaveBeenCalled();
    expect(t.api.registerVoip).toHaveBeenNthCalledWith(2, "dev_phone", replacement.token, replacement.environment);
    expect(iosCallKitSnapshot().mode).toBe(true);
  });

  it("finishes an invalidation before registering the next PushKit token", async () => {
    const t = setup();
    const first = { token: "a".repeat(64), environment: "production" };
    const replacement = { token: "b".repeat(64), environment: "production" };
    t.native.setRegistration(first);
    t.coordinator.start();
    await t.coordinator.registerVoip("dev_phone", "bob");
    let acknowledge!: (value: object) => void;
    t.api.unregisterVoip.mockImplementationOnce(() => new Promise((resolve) => { acknowledge = resolve; }));

    t.native.setRegistration(null);
    t.native.emit("voipTokenInvalidated", {});
    await t.flush();
    expect(t.api.unregisterVoip).toHaveBeenCalledWith("dev_phone");
    expect(iosCallKitSnapshot().mode).toBe(false);
    t.native.setRegistration(replacement);
    t.native.emit("voipToken", replacement);
    await t.flush();
    expect(t.api.registerVoip).toHaveBeenCalledTimes(1);

    acknowledge({});
    await t.flush();
    expect(t.api.registerVoip).toHaveBeenNthCalledWith(2, "dev_phone", replacement.token, replacement.environment);
    expect(iosCallKitSnapshot().mode).toBe(true);
  });

  it("sign-out (scope reset) ends CallKit and stops VoIP; a company switch does not", async () => {
    const t = setup();
    t.native.setRegistration({ token: "a".repeat(64), environment: "production" });
    t.coordinator.start();
    setActiveIosCallKit(t.coordinator);
    await t.coordinator.registerVoip("dev_phone");
    t.native.emit("incomingPush", ring);
    await t.flush();
    resetIosCallKit("company_switch");
    resetIosCallKit("denied");
    expect(t.native.signOut).not.toHaveBeenCalled();
    expect(t.coordinator.phase("call_1")).toBe("ringing");
    resetIosCallKit("logout");
    expect(t.native.signOut).toHaveBeenCalledTimes(1);
    expect(t.coordinator.phase("call_1")).toBeUndefined();
    expect(iosCallKitSnapshot()).toEqual({ mode: false, ringing: 0 });
    // Signed out: a ring that still arrives is ended, never answered.
    t.hooks.signedIn.mockReturnValue(false);
    t.native.emit("incomingPush", ring);
    await t.flush();
    expect(t.log).toContain(`ended:call_1:${CX_ENDED.failed}`);
  });

  it("stop() unsubscribes everything", () => {
    const t = setup();
    t.coordinator.start();
    t.coordinator.stop();
    expect(t.native.listenerCount()).toBe(0);
  });
});

describe("fix round 1: answer outcome, release, audio engine, VoIP registration", () => {
  async function ringing(t: ReturnType<typeof setup>) {
    t.coordinator.start();
    t.native.emit("incomingPush", ring);
    await t.flush();
    t.log.length = 0;
  }

  it("an /answer whose reply was lost continues when this device holds the reservation", async () => {
    const t = setup();
    await ringing(t);
    t.api.answer.mockRejectedValueOnce({ status: 0, code: "cancelled" });
    t.api.callState.mockResolvedValueOnce({
      call: { id: "call_1", phase: "connecting" },
      participants: [{ userId: "bob", state: "accepted", deviceId: "dev_phone", reservationId: "rsv_9" }],
    });
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.log).toEqual(["prejoin", "fulfill:call_1", "connect", "setCall"]);
  });

  it("an /answer whose reply was lost fails when the reservation is not ours", async () => {
    const t = setup();
    await ringing(t);
    t.api.answer.mockRejectedValueOnce({ status: 0, code: "network" });
    t.api.callState.mockResolvedValueOnce({
      call: { id: "call_1", phase: "connecting" },
      participants: [{ userId: "bob", state: "accepted", deviceId: "dev_web", reservationId: "rsv_9" }],
    });
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.log).toEqual(["prejoin", `fail:call_1:${CX_ENDED.failed}`]);
    expect(t.hooks.connect).not.toHaveBeenCalled();
  });

  it("gives the reservation back when the person hung up while /answer was in flight", async () => {
    const t = setup();
    await ringing(t);
    let reply: (v: unknown) => void = () => {};
    t.api.answer.mockImplementationOnce(() => new Promise((resolve) => (reply = resolve)));
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    // The native 20 s answer timeout (or the person) ended the call.
    t.native.emit("end", { callId: "call_1", phase: "answering", timedOut: true });
    reply({ participant: { reservationId: "rsv_1" } });
    await t.flush();
    expect(t.log).toEqual(["prejoin", "leave:call_1", "release:call_1:rsv_1"]);
    expect(t.native.fulfillAnswer).not.toHaveBeenCalled();
    expect(t.hooks.connect).not.toHaveBeenCalled();
  });

  it("holds WebRTC's audio engine from the answer until CallKit activates the session", async () => {
    const t = setup();
    await ringing(t);
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.hooks.engine.mock.calls).toEqual([[false]]);
    expect(t.coordinator.ownsAudio("call_1")).toBe(true);
    t.native.emit("audioActivated", { handledNatively: true });
    // An interruption while the call is live holds it again.
    t.native.emit("audioDeactivated", { handledNatively: true });
    t.native.emit("audioActivated", { handledNatively: true });
    t.native.emit("end", { callId: "call_1", phase: "active" });
    t.native.emit("audioDeactivated", { handledNatively: true });
    expect(t.hooks.engine.mock.calls).toEqual([[false], [true], [false], [true]]);
    // Still CallKit's after it ended: LiveKit does not stop that session.
    expect(t.coordinator.ownsAudio("call_1")).toBe(true);
  });

  it("restores the engine when an answer fails, and never owns an app-started call's audio", async () => {
    const t = setup();
    await ringing(t);
    t.api.answer.mockRejectedValueOnce({ status: 409, code: "answered_elsewhere" });
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.hooks.engine.mock.calls).toEqual([[false], [true]]);
    t.coordinator.syncActiveCall({ id: "call_5", kind: "audio", name: "Workspace call" });
    expect(t.coordinator.ownsAudio("call_5")).toBe(false);
  });

  it("retries a 404 on return to foreground and rebinds the same user after sign-in", async () => {
    const t = setup();
    t.native.setRegistration({ token: "a".repeat(64), environment: "production" });
    t.api.registerVoip.mockRejectedValueOnce({ status: 404, code: "" });
    setIosCallKitMode(true);
    t.coordinator.start();
    await t.coordinator.registerVoip("dev_phone", "bob");
    expect(iosCallKitSnapshot().mode).toBe(false);
    await t.coordinator.registerVoip("dev_phone", "bob");
    expect(t.api.registerVoip).toHaveBeenCalledTimes(2);
    expect(iosCallKitSnapshot().mode).toBe(true);
    t.hooks.sessionKey.mockReturnValue("session_2");
    await t.coordinator.registerVoip("dev_phone", "bob");
    expect(t.api.registerVoip).toHaveBeenCalledTimes(3);
  });

  it("asks PushKit for its current token when the server retired the registered one", async () => {
    const t = setup();
    t.native.setRegistration({ token: "a".repeat(64), environment: "production" });
    t.coordinator.start();
    await t.coordinator.registerVoip("dev_phone", "bob");
    expect(t.api.registerVoip).toHaveBeenCalledTimes(1);
    // A later rotation arrives for a token APNs reported unregistered.
    t.native.setRegistration({ token: "b".repeat(64), environment: "production" });
    t.api.registerVoip.mockRejectedValueOnce({ status: 410, code: "voip_token_retired" });
    t.native.emit("voipToken", { token: "b".repeat(64), environment: "production" });
    await t.flush();
    expect(t.native.refreshVoIP).toHaveBeenCalledTimes(1);
    expect(iosCallKitSnapshot().mode).toBe(false);
    // PushKit hands over its current token: registered again.
    t.native.setRegistration({ token: "c".repeat(64), environment: "production" });
    t.native.emit("voipToken", { token: "c".repeat(64), environment: "production" });
    await t.flush();
    expect(t.api.registerVoip).toHaveBeenLastCalledWith("dev_phone", "c".repeat(64), "production");
    expect(iosCallKitSnapshot().mode).toBe(true);
  });
});

describe("fix round 2: no re-registration loop, account change, reservation id", () => {
  async function ringing(t: ReturnType<typeof setup>) {
    t.coordinator.start();
    t.native.emit("incomingPush", ring);
    await t.flush();
    t.log.length = 0;
  }

  it("stops when PushKit hands back the same retired token (no loop)", async () => {
    const t = setup();
    const token = "a".repeat(64);
    t.native.setRegistration({ token, environment: "production" });
    t.api.registerVoip.mockRejectedValue({ status: 410, code: "voip_token_retired" });
    t.coordinator.start();
    await t.coordinator.registerVoip("dev_phone", "bob");
    expect(t.native.refreshVoIP).toHaveBeenCalledTimes(1);
    // PushKit keeps one token for the life of an install.
    for (let i = 0; i < 5; i++) {
      t.native.emit("voipToken", { token, environment: "production" });
      await t.flush();
      await t.coordinator.registerVoip("dev_phone", "bob");
    }
    expect(t.api.registerVoip).toHaveBeenCalledTimes(1);
    expect(t.native.refreshVoIP).toHaveBeenCalledTimes(1);
    expect(iosCallKitSnapshot().mode).toBe(false);
    // A new sign-in may try again, once.
    t.api.registerVoip.mockResolvedValue({ enabled: true });
    await t.coordinator.registerVoip("dev_phone", "carol");
    expect(t.api.registerVoip).toHaveBeenCalledTimes(2);
  });

  it("stops when the refreshed token is retired too", async () => {
    const t = setup();
    t.native.setRegistration({ token: "a".repeat(64), environment: "production" });
    t.api.registerVoip.mockRejectedValue({ status: 410, code: "voip_token_retired" });
    t.coordinator.start();
    await t.coordinator.registerVoip("dev_phone", "bob");
    t.native.setRegistration({ token: "b".repeat(64), environment: "production" });
    t.native.emit("voipToken", { token: "b".repeat(64), environment: "production" });
    await t.flush();
    t.native.setRegistration({ token: "c".repeat(64), environment: "production" });
    t.native.emit("voipToken", { token: "c".repeat(64), environment: "production" });
    await t.flush();
    expect(t.api.registerVoip).toHaveBeenCalledTimes(2);
    expect(t.native.refreshVoIP).toHaveBeenCalledTimes(1);
  });

  it("does not re-read the call under a new account after the answer", async () => {
    const t = setup();
    await ringing(t);
    t.api.answer.mockRejectedValueOnce({ status: 0, code: "account_changed" });
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.api.callState).toHaveBeenCalledTimes(1);
    expect(t.log).toEqual(["prejoin", `fail:call_1:${CX_ENDED.failed}`]);
    expect(t.api.release).not.toHaveBeenCalled();
  });

  it("treats a re-read without a reservation id as not held", async () => {
    const t = setup();
    await ringing(t);
    t.api.answer.mockRejectedValueOnce({ status: 0, code: "cancelled" });
    t.api.callState.mockResolvedValueOnce({
      call: { id: "call_1", phase: "connecting" },
      participants: [{ userId: "bob", state: "accepted", deviceId: "dev_phone" }],
    });
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    expect(t.log).toEqual(["prejoin", `fail:call_1:${CX_ENDED.failed}`]);
    expect(t.hooks.connect).not.toHaveBeenCalled();
  });

  it("never releases with another account's session", async () => {
    const t = setup();
    await ringing(t);
    let reply: (v: unknown) => void = () => {};
    t.api.answer.mockImplementationOnce(() => new Promise((resolve) => (reply = resolve)));
    t.native.emit("answer", { callId: "call_1" });
    await t.flush();
    t.native.emit("end", { callId: "call_1", phase: "answering" });
    t.hooks.sessionKey.mockReturnValue("session_2");
    reply({ participant: { reservationId: "rsv_1" } });
    await t.flush();
    expect(t.api.release).not.toHaveBeenCalled();
  });
});
