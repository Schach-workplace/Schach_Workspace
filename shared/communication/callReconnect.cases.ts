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

  it("backs off exponentially with bounded jitter: first at once, never above 8 s", () => {
    expect(callRenewalDelay(0, () => 0.7)).toBe(0);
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

  it("renews the same reservation at once after a provider drop and rejoins with the new grant", async () => {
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
    expect(at).toEqual([0, 500, 1500, 3500, 7500, 15500, 23500]);
    expect(ends).toEqual(["expired"]);
    expect(r.state).toBe("expired");
    expect(b.calls).toEqual(["reconnecting:call_1", "ended:call_1:expired"]);
    expect(c.pending()).toBe(0);
    expect(r.dropped(R.SIGNAL_CLOSE)).toBe("renew");
    await c.advance(10000);
    expect(at.length).toBe(7);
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
      random: () => 1,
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
}
