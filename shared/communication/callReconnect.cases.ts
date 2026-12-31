// Shared by the web and native suites (T033): both clients reconnect and
// hand off through the same state machine.
export function registerCallReconnectCases(
  it: any,
  expect: any,
  implementation: typeof import("./callReconnect"),
) {
  const {
    CALL_DISCONNECT_REASON: R,
    CALL_RECONNECT_POLICY,
    NOOP_NATIVE_CALL_BRIDGE,
    bindNativeCallBridge,
    callDisconnectAction,
    callDropReason,
    callMovedAway,
    callReconnectMessage,
    callRenewalDelay,
    canOfferHandoff,
    classifyCallRenewal,
    createCallReconnector,
  } = implementation;

  // A manual clock: timers run only when the test advances time.
  function clock() {
    let t = 0;
    let id = 0;
    const timers = new Map<number, { at: number; fn: () => void }>();
    return {
      now: () => t,
      setTimer: (fn: () => void, ms: number) => {
        timers.set(++id, { at: t + ms, fn });
        return id;
      },
      clearTimer: (h: unknown) => void timers.delete(h as number),
      pending: () => timers.size,
      async advance(ms: number) {
        const end = t + ms;
        await flush();
        for (;;) {
          const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
          if (!next || next[1].at > end) break;
          timers.delete(next[0]);
          t = next[1].at;
          next[1].fn();
          await flush();
        }
        t = end;
        await flush();
      },
    };
  }
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  function recordingBridge() {
    const calls: string[] = [];
    let network: (() => void) | undefined;
    let route: ((r: any) => void) | undefined;
    return {
      calls,
      fireNetwork: () => network?.(),
      fireRoute: (r: string) => route?.(r),
      bridge: {
        reportReconnecting: (id: string) => calls.push(`reconnecting:${id}`),
        reportReconnected: (id: string) => calls.push(`reconnected:${id}`),
        reportHandedOff: (id: string) => calls.push(`handed_off:${id}`),
        reportEnded: (id: string, reason: string) => calls.push(`ended:${id}:${reason}`),
        onAudioRouteChange: (l: (r: any) => void) => {
          route = l;
          return () => (route = undefined);
        },
        onNetworkChange: (l: () => void) => {
          network = l;
          return () => (network = undefined);
        },
      },
    };
  }
  const apiError = (status: number, code = "") => Object.assign(new Error(code || String(status)), { status, code });
  const errorInfo = (e: any) => ({ status: e?.status, code: e?.code });

  it("takes a leave that LiveKit sent itself while it reconnected for a lost connection", () => {
    expect(callDropReason(R.CLIENT_INITIATED, true)).toBeUndefined();
    expect(callDisconnectAction(callDropReason(R.CLIENT_INITIATED, true))).toEqual({ action: "renew", cause: "unknown" });
    expect(callDropReason(R.CLIENT_INITIATED, false)).toBe(R.CLIENT_INITIATED);
    for (const reason of [R.ROOM_DELETED, R.PARTICIPANT_REMOVED, R.SIGNAL_CLOSE, undefined]) expect(callDropReason(reason, true)).toBe(reason);
  });

  it("maps provider disconnect reasons to a local leave, an end or a renewal cause", () => {
    expect(callDisconnectAction(R.CLIENT_INITIATED)).toEqual({ action: "local" });
    expect(callDisconnectAction(R.ROOM_DELETED)).toEqual({ action: "end" });
    expect(callDisconnectAction(R.ROOM_CLOSED)).toEqual({ action: "end" });
    expect(callDisconnectAction(R.PARTICIPANT_REMOVED)).toEqual({ action: "renew", cause: "removed" });
    expect(callDisconnectAction(R.DUPLICATE_IDENTITY)).toEqual({ action: "renew", cause: "removed" });
    expect(callDisconnectAction(R.MEDIA_FAILURE)).toEqual({ action: "renew", cause: "media_lost" });
    expect(callDisconnectAction(R.SIGNAL_CLOSE)).toEqual({ action: "renew", cause: "signal_lost" });
    expect(callDisconnectAction(R.CONNECTION_TIMEOUT)).toEqual({ action: "renew", cause: "signal_lost" });
    expect(callDisconnectAction(R.JOIN_FAILURE)).toEqual({ action: "renew", cause: "signal_lost" });
    expect(callDisconnectAction(undefined)).toEqual({ action: "renew", cause: "unknown" });
    expect(callDisconnectAction(R.UNKNOWN_REASON)).toEqual({ action: "renew", cause: "unknown" });
  });

  it("backs off exponentially with bounded jitter: first within 0.5 s, never above 8 s", () => {
    expect(callRenewalDelay(0, () => 0)).toBe(0);
    expect(callRenewalDelay(0, () => 1)).toBe(500);
    expect(callRenewalDelay(0, () => 0.7)).toBe(350);
    expect(callRenewalDelay(0, () => 9)).toBe(500);
    expect(callRenewalDelay(0, () => 1, { ...CALL_RECONNECT_POLICY, firstJitterMs: 200 })).toBe(200);
    expect(CALL_RECONNECT_POLICY.firstJitterMs).toBe(500);
    const caps = [500, 1000, 2000, 4000, 8000, 8000, 8000];
    caps.forEach((cap, i) => {
      expect(callRenewalDelay(i + 1, () => 0)).toBe(cap / 2);
      expect(callRenewalDelay(i + 1, () => 1)).toBe(cap);
      const mid = callRenewalDelay(i + 1, () => 0.5);
      expect(mid).toBeGreaterThanOrEqual(cap / 2);
      expect(mid).toBeLessThanOrEqual(cap);
    });
    expect(callRenewalDelay(40, () => 5)).toBe(8000);
    expect(CALL_RECONNECT_POLICY.graceMs).toBe(30000);
  });

  it("classifies renewal refusals into handed off, ended, expired, denied or retry", () => {
    expect(classifyCallRenewal(410, "handed_off")).toBe("handed_off");
    expect(classifyCallRenewal(410, "call_ended")).toBe("ended");
    expect(classifyCallRenewal(410, "reconnect_expired")).toBe("expired");
    expect(classifyCallRenewal(409, "stale_reservation")).toBe("expired");
    expect(classifyCallRenewal(429, "renewal_limit")).toBe("expired");
    expect(classifyCallRenewal(404, "not_found")).toBe("denied");
    expect(classifyCallRenewal(403)).toBe("denied");
    expect(classifyCallRenewal(503, "calls_unconfigured")).toBe("retry");
    expect(classifyCallRenewal(500)).toBe("retry");
    expect(classifyCallRenewal(undefined)).toBe("retry");
    expect(callReconnectMessage("handed_off")).toBe("This call moved to your other device.");
    expect(canOfferHandoff("answered_elsewhere")).toBe(true);
    expect(canOfferHandoff("call_ended")).toBe(false);
  });

  it("renews the same reservation after a provider drop and rejoins with the new grant", async () => {
    const c = clock();
    const b = recordingBridge();
    const causes: string[] = [];
    const grants: string[] = [];
    const drops: string[] = [];
    const r = createCallReconnector({
      callId: "call_1",
      renew: async (cause) => {
        causes.push(cause);
        return "grant-2";
      },
      onGrant: (g) => grants.push(g),
      onEnd: () => {
        throw new Error("must not end");
      },
      onDrop: (cause) => drops.push(cause),
      errorInfo,
      bridge: b.bridge,
      random: () => 0,
      ...c,
    });
    expect(r.dropped(R.SIGNAL_CLOSE)).toBe("renew");
    await flush();
    expect(causes).toEqual(["signal_lost"]);
    expect(drops).toEqual(["signal_lost"]);
    expect(grants).toEqual(["grant-2"]);
    expect(r.state).toBe("rejoining");
    r.connected();
    expect(r.state).toBe("connected");
    expect(b.calls).toEqual(["reconnecting:call_1", "reconnected:call_1"]);
  });

  it("retries with backoff inside the 30 s grace, then gives up once", async () => {
    const c = clock();
    const b = recordingBridge();
    const at: number[] = [];
    const ends: string[] = [];
    const r = createCallReconnector({
      callId: "call_1",
      renew: async () => {
        at.push(c.now());
        throw apiError(503, "calls_unconfigured");
      },
      onGrant: () => {},
      onEnd: (end) => ends.push(end),
      errorInfo,
      bridge: b.bridge,
      random: () => 1,
      ...c,
    });
    r.dropped(R.CONNECTION_TIMEOUT);
    await c.advance(60000);
    expect(at).toEqual([500, 1000, 2000, 4000, 8000, 16000, 24000]);
    expect(ends).toEqual(["expired"]);
    expect(r.state).toBe("expired");
    expect(b.calls).toEqual(["reconnecting:call_1", "ended:call_1:expired"]);
    expect(c.pending()).toBe(0);
    expect(r.dropped(R.SIGNAL_CLOSE)).toBe("renew");
    await c.advance(10000);
    expect(at.length).toBe(7);
  });

  it("counts the grace from the moment the link was lost, and leaves time for real tries", async () => {
    // LiveKit tried by itself before it told us; that time is part of the 30 s.
    for (const [lostFor, left] of [[5_000, 25_000], [29_000, 15_000], [90_000, 15_000], [-1_000, 30_000]]) {
      let at = 1_000_000;
      const timers: { fn: () => void; at: number }[] = [];
      const ends: string[] = [];
      let tries = 0;
      const r = createCallReconnector({
        callId: "call_1",
        renew: async () => {
          tries++;
          throw { status: 0 };
        },
        onGrant: () => {},
        onEnd: (end) => ends.push(end),
        errorInfo: () => ({}),
        now: () => at,
        random: () => 0.5,
        setTimer: (fn, ms) => timers.push({ fn, at: at + ms }),
      });
      r.connected();
      const from = at;
      expect(r.dropped(R.SIGNAL_CLOSE, at - lostFor)).toBe("renew");
      while (timers.length) {
        const timer = timers.shift()!;
        at = timer.at;
        timer.fn();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(ends).toEqual(["expired"]);
      expect(tries).toBeGreaterThan(3);
      expect(at - from).toBeLessThan(left);
      expect(at - from).toBeGreaterThan(left - CALL_RECONNECT_POLICY.maxMs);
    }
  });

  it("ends quietly as handed off when the call moved to another device", async () => {
    const c = clock();
    const b = recordingBridge();
    const ends: string[] = [];
    let calls = 0;
    const r = createCallReconnector({
      callId: "call_1",
      renew: async () => {
        calls++;
        throw apiError(410, "handed_off");
      },
      onGrant: () => {},
      onEnd: (end) => ends.push(end),
      errorInfo,
      bridge: b.bridge,
      ...c,
    });
    r.dropped(R.PARTICIPANT_REMOVED);
    await c.advance(30000);
    expect(calls).toBe(1);
    expect(ends).toEqual(["handed_off"]);
    expect(b.calls).toEqual(["reconnecting:call_1", "handed_off:call_1"]);
  });

  it("stops at once on a revoked device or access", async () => {
    const c = clock();
    const ends: string[] = [];
    const r = createCallReconnector({
      callId: "call_1",
      renew: async () => {
        throw apiError(404, "not_found");
      },
      onGrant: () => {},
      onEnd: (end) => ends.push(end),
      errorInfo,
      ...c,
    });
    r.dropped(R.SIGNAL_CLOSE);
    await c.advance(30000);
    expect(ends).toEqual(["denied"]);
  });

  it("retries at once with cause network_change when the network changes while waiting", async () => {
    const c = clock();
    const b = recordingBridge();
    const causes: string[] = [];
    let fail = true;
    const rolls = [0];
    const r = createCallReconnector({
      callId: "call_1",
      renew: async (cause) => {
        causes.push(`${c.now()}:${cause}`);
        if (fail) throw new TypeError("offline");
        return "grant";
      },
      onGrant: () => {},
      onEnd: () => {},
      errorInfo,
      bridge: b.bridge,
      random: () => rolls.shift() ?? 1,
      ...c,
    });
    const unbind = bindNativeCallBridge(b.bridge, r);
    r.dropped(R.SIGNAL_CLOSE);
    await c.advance(100);
    expect(r.state).toBe("waiting");
    fail = false;
    b.fireNetwork();
    await flush();
    expect(causes).toEqual(["0:signal_lost", "100:network_change"]);
    expect(r.state).toBe("rejoining");
    expect(c.pending()).toBe(0);
    b.fireNetwork(); // not waiting: nothing happens
    await flush();
    expect(causes.length).toBe(2);
    unbind();
  });

  it("keeps the grace window when the fresh grant fails to connect", async () => {
    const c = clock();
    const at: number[] = [];
    const ends: string[] = [];
    const r = createCallReconnector({
      callId: "call_1",
      renew: async () => {
        at.push(c.now());
        return "grant";
      },
      onGrant: () => {},
      onEnd: (end) => ends.push(end),
      errorInfo,
      random: () => 1,
      ...c,
    });
    r.dropped(R.SIGNAL_CLOSE);
    await flush();
    for (let i = 0; i < 10; i++) {
      await c.advance(3000);
      if (r.state === "rejoining") r.dropped(R.JOIN_FAILURE);
      await c.advance(9000);
    }
    expect(ends).toEqual(["expired"]);
    expect(at[at.length - 1]).toBeLessThan(CALL_RECONNECT_POLICY.graceMs);
  });

  it("ignores a local leave, ends on a closed room and stops timers on dispose", async () => {
    const c = clock();
    const ends: string[] = [];
    let calls = 0;
    const make = () =>
      createCallReconnector({
        callId: "call_1",
        renew: async () => {
          calls++;
          throw apiError(502);
        },
        onGrant: () => {},
        onEnd: (end) => ends.push(end),
        errorInfo,
        random: () => 0,
        ...c,
      });
    const a = make();
    expect(a.dropped(R.CLIENT_INITIATED)).toBe("local");
    expect(calls).toBe(0);
    expect(a.dropped(R.ROOM_DELETED)).toBe("end");
    expect(ends).toEqual(["ended"]);
    const b = make();
    b.dropped(R.SIGNAL_CLOSE);
    await flush();
    expect(calls).toBe(1);
    b.dispose();
    await c.advance(60000);
    expect(calls).toBe(1);
    expect(b.state).toBe("closed");
  });

  it("spreads the first renewal over 0..500 ms so a mass drop does not burst one call row", async () => {
    const c = clock();
    const at: number[] = [];
    const make = (roll: number) =>
      createCallReconnector({
        callId: "call_1",
        renew: async () => {
          at.push(c.now());
          return "grant";
        },
        onGrant: () => {},
        onEnd: () => {},
        errorInfo,
        random: () => roll,
        ...c,
      });
    const late = make(1);
    late.dropped(R.SIGNAL_CLOSE);
    await flush();
    expect(at).toEqual([]);
    expect(late.state).toBe("waiting");
    await c.advance(499);
    expect(at).toEqual([]);
    await c.advance(1);
    expect(at).toEqual([500]);
    const early = make(0.2);
    early.dropped(R.SIGNAL_CLOSE);
    await c.advance(1000);
    expect(at).toEqual([500, 600]);
    // A network change during the first wait renews at once.
    const b = recordingBridge();
    const moved = make(1);
    const unbind = bindNativeCallBridge(b.bridge, moved);
    moved.dropped(R.SIGNAL_CLOSE);
    await c.advance(100);
    b.fireNetwork();
    await flush();
    expect(at).toEqual([500, 600, 1600]);
    unbind();
  });

  it("ends quietly as handed off when told the call moved, whatever it was doing", async () => {
    const c = clock();
    const b = recordingBridge();
    const ends: string[] = [];
    const grants: string[] = [];
    let release: (g: string) => void = () => {};
    const r = createCallReconnector({
      callId: "call_1",
      renew: () => new Promise<string>((resolve) => (release = resolve)),
      onGrant: (g) => grants.push(g),
      onEnd: (end) => ends.push(end),
      errorInfo,
      bridge: b.bridge,
      random: () => 0,
      ...c,
    });
    r.dropped(R.SIGNAL_CLOSE);
    await flush();
    expect(r.state).toBe("renewing");
    r.movedAway();
    release("late-grant");
    await c.advance(30000);
    expect(ends).toEqual(["handed_off"]);
    expect(grants).toEqual([]);
    expect(b.calls).toEqual(["reconnecting:call_1", "handed_off:call_1"]);
    r.movedAway();
    expect(ends).toEqual(["handed_off"]);
    const idle = createCallReconnector({ callId: "call_2", renew: async () => "g", onGrant: () => {}, onEnd: (end) => ends.push(end), errorInfo, ...c });
    idle.movedAway();
    expect(ends).toEqual(["handed_off", "handed_off"]);
    expect(idle.state).toBe("handed_off");
  });

  it("acts on a call_moved frame only for this call, another device and a newer epoch", () => {
    const own = { callId: "call_1", deviceId: "phone", deviceEpoch: 3 };
    expect(callMovedAway({ callId: "call_1", deviceId: "web", deviceEpoch: 4 }, own)).toBe(true);
    expect(callMovedAway({ callId: "call_1", deviceId: "phone", deviceEpoch: 4 }, own)).toBe(false);
    expect(callMovedAway({ callId: "call_1", deviceId: "web", deviceEpoch: 3 }, own)).toBe(false);
    expect(callMovedAway({ callId: "call_2", deviceId: "web", deviceEpoch: 9 }, own)).toBe(false);
    expect(callMovedAway({ callId: "call_1", deviceId: "web", deviceEpoch: 1 }, { callId: "call_1", deviceId: "phone" })).toBe(true);
    expect(callMovedAway({ callId: "call_1", deviceId: "web", deviceEpoch: 1 }, { callId: "call_1" })).toBe(false);
  });

  it("passes audio route changes on without reconnecting; the no-op bridge is inert", () => {
    const b = recordingBridge();
    const seen: string[] = [];
    let changed = 0;
    const off = bindNativeCallBridge(b.bridge, { networkChanged: () => changed++ }, (route) => seen.push(route));
    b.fireRoute("bluetooth");
    expect(seen).toEqual(["bluetooth"]);
    expect(changed).toBe(0);
    off();
    b.fireRoute("speaker");
    b.fireNetwork();
    expect(seen).toEqual(["bluetooth"]);
    expect(changed).toBe(0);
    const unsubscribe = NOOP_NATIVE_CALL_BRIDGE.onNetworkChange(() => {});
    expect(typeof unsubscribe).toBe("function");
    NOOP_NATIVE_CALL_BRIDGE.reportReconnecting("x");
  });

  it("keeps the local media choices across a drop; only own mutes and publishes count", () => {
    const listeners = new Map<string, Set<(...args: any[]) => void>>();
    const me = { isLocal: true };
    const room = {
      localParticipant: me,
      on(event: string, fn: (...args: any[]) => void) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
      },
      off(event: string, fn: (...args: any[]) => void) {
        listeners.get(event)?.delete(fn);
      },
    };
    const emit = (event: string, ...args: unknown[]) => {
      for (const fn of [...(listeners.get(event) ?? [])]) fn(...args);
    };
    const intent = implementation.initialCallMediaIntent();
    expect(intent).toEqual({ microphone: true, camera: false });
    const stop = implementation.trackCallMediaIntent(room, intent);
    emit("localTrackPublished", { source: "microphone" }, me);
    emit("localTrackPublished", { source: "camera" }, me);
    emit("localTrackPublished", { source: "screen_share" }, me);
    expect(intent).toEqual({ microphone: true, camera: true });
    emit("trackMuted", { source: "camera" }, { isLocal: false });
    expect(intent.camera).toBe(true);
    emit("trackMuted", { source: "microphone" }, me);
    emit("localTrackUnpublished", { source: "microphone" }, me);
    emit("localTrackUnpublished", { source: "camera" }, me);
    expect(intent).toEqual({ microphone: false, camera: true });
    emit("trackUnmuted", { source: "microphone" }, me);
    expect(intent.microphone).toBe(true);
    emit("localTrackPublished", { source: "microphone", isMuted: true }, me);
    expect(intent.microphone).toBe(false);
    stop();
    emit("trackUnmuted", { source: "microphone" }, me);
    expect(intent.microphone).toBe(false);
  });
}
