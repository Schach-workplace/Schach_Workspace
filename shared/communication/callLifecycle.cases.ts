// Shared by the web and native suites (T028): both clients read call phases
// and sequence participant reports the same way.
export function registerCallLifecycleCases(
  it: any,
  expect: any,
  implementation: typeof import("./callLifecycle"),
) {
  const { callPhase, createCallReporter, isTerminalCallPhase, bindCallLifecycleRoom, callReporterForConnection, createCallReporterLifetime } =
    implementation;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  function fakeRoom(state?: string) {
    const listeners = new Map<string, Set<(...args: any[]) => void>>();
    return {
      state,
      on(event: string, listener: (...args: any[]) => void) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(listener);
      },
      off(event: string, listener: (...args: any[]) => void) {
        listeners.get(event)?.delete(listener);
      },
      emit(event: string, ...args: any[]) {
        for (const listener of [...(listeners.get(event) ?? [])]) listener(...args);
      },
      count: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
    };
  }
  function recorder() {
    const sent: { body: { seq: number; event: string; reason: string }; keepalive: boolean }[] = [];
    const reporter = createCallReporter({ deviceId: "dev", reservationId: "rsv" }, async (body, options) => {
      sent.push({ body, keepalive: !!options.keepalive });
    });
    const events = () => sent.map((s) => `${s.body.seq}:${s.body.event}:${s.body.reason}`);
    return { reporter, sent, events };
  }

  it.each([
    ["a canonical phase", { state: "active", phase: "reconnecting" }, "reconnecting"],
    ["a legacy ringing call", { state: "active" }, "ringing"],
    ["a legacy answered call", { state: "active", answeredAt: "2026-12-16T10:00:00Z" }, "connecting"],
    ["a legacy missed call", { state: "missed" }, "missed"],
    ["a legacy ended call", { state: "ended" }, "ended"],
  ])("derives the phase of %s", (_name: string, row: { state: string }, phase: string) => {
    expect(callPhase(row)).toBe(phase);
  });

  it("knows which phases are terminal", () => {
    for (const phase of ["ended", "missed", "cancelled", "declined", "failed"]) expect(isTerminalCallPhase(phase)).toBe(true);
    for (const phase of ["ringing", "connecting", "active", "reconnecting", undefined]) expect(isTerminalCallPhase(phase)).toBe(false);
  });

  it("sends reports in order with increasing sequence numbers and no duplicates", async () => {
    const sent: { seq: number; event: string; reason: string; reservationId: string }[] = [];
    const reporter = createCallReporter({ deviceId: "dev", reservationId: "rsv" }, async (body) => {
      sent.push(body);
    });
    void reporter.report("media_active");
    void reporter.report("media_active");
    void reporter.report("first_audio");
    void reporter.report("first_audio");
    void reporter.report("reconnecting", "network_lost");
    void reporter.report("media_active");
    void reporter.report("left", "user_left");
    await reporter.report("media_active");
    expect(sent.map((b) => `${b.seq}:${b.event}:${b.reason}`)).toEqual([
      "1:media_active:",
      "2:first_audio:",
      "3:reconnecting:network_lost",
      "4:media_active:",
      "5:left:user_left",
    ]);
    expect(sent.every((b) => b.reservationId === "rsv")).toBe(true);
    expect(reporter.closed).toBe(true);
  });

  it("stops after the server says the device lost the call", async () => {
    let calls = 0;
    const reporter = createCallReporter(
      { deviceId: "dev", reservationId: "rsv" },
      async () => {
        calls++;
        throw new Error("answered_elsewhere");
      },
      (error: unknown) => (error as Error).message === "answered_elsewhere",
    );
    await reporter.report("media_active");
    await reporter.report("first_video");
    expect(calls).toBe(1);
    expect(reporter.closed).toBe(true);
  });

  it("sends nothing after stop", async () => {
    let calls = 0;
    const reporter = createCallReporter({ deviceId: "dev", reservationId: "rsv" }, async () => {
      calls++;
    });
    reporter.stop();
    await reporter.report("left", "user_left");
    expect(calls).toBe(0);
  });

  it("keeps reporting after a transient failure", async () => {
    let calls = 0;
    const reporter = createCallReporter({ deviceId: "dev", reservationId: "rsv" }, async () => {
      calls++;
      if (calls === 1) throw new Error("offline");
    });
    await reporter.report("media_active");
    await reporter.report("first_audio");
    expect(calls).toBe(2);
    expect(reporter.closed).toBe(false);
  });

  it("sends a leave at once with keepalive when the page goes away", async () => {
    let release: () => void = () => {};
    const sent: string[] = [];
    const reporter = createCallReporter({ deviceId: "dev", reservationId: "rsv" }, (body, options) => {
      sent.push(`${body.seq}:${body.event}:${options.keepalive ? "keepalive" : "queued"}`);
      return body.seq === 1 ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
    });
    void reporter.report("media_active");
    await wait(0);
    await reporter.report("left", "app_closed", { immediate: true });
    expect(sent).toEqual(["1:media_active:queued", "2:left:keepalive"]);
    release();
    expect(reporter.closed).toBe(true);
  });

  it("binds a room: media, first frames, reconnects; unbinding removes every listener", async () => {
    const { reporter, events } = recorder();
    const room = fakeRoom();
    const unbind = bindCallLifecycleRoom(room, reporter, 5);
    room.emit("localTrackPublished");
    room.emit("trackSubscribed", { kind: "audio" });
    room.emit("trackSubscribed", { kind: "video" });
    room.emit("trackSubscribed", { kind: "audio" });
    room.emit("reconnecting");
    room.emit("reconnected");
    await reporter.report("first_video");
    expect(events()).toEqual(["1:media_active:", "2:first_audio:", "3:first_video:", "4:reconnecting:network_lost", "5:media_active:"]);
    unbind();
    expect(room.count()).toBe(0);
  });

  it("reports media_active for a listen-only device that only receives", async () => {
    const { reporter, events } = recorder();
    const room = fakeRoom();
    bindCallLifecycleRoom(room, reporter, 5);
    room.emit("trackSubscribed", { kind: "audio" });
    await reporter.report("first_audio");
    expect(events()).toEqual(["1:media_active:", "2:first_audio:"]);
  });

  it("reports media_active when a renewed connection sends and receives nothing (T033, muted)", async () => {
    const { reporter, events } = recorder();
    const room = fakeRoom();
    const unbind = bindCallLifecycleRoom(room, reporter, 5);
    room.emit("localTrackPublished");
    // The drop: the reconnector reports it, then the renewed room connects.
    void reporter.report("reconnecting", "network_lost");
    await wait(30);
    expect(events()).toEqual(["1:media_active:", "2:reconnecting:network_lost"]);
    room.emit("connected");
    await wait(30);
    expect(events().slice(2)).toEqual(["3:media_active:listen_only"]);
    unbind();
  });

  it("tells the server that the media is back after LiveKit repaired the link by itself", async () => {
    // The server saw the device leave and waits for its media. Without a report
    // it ends a call that is running again.
    for (const [back, published] of [["reconnected", false], ["connected", true]] as const) {
      const { reporter, events } = recorder();
      const room = fakeRoom();
      const unbind = bindCallLifecycleRoom(room, reporter, 5);
      room.emit("localTrackPublished");
      room.emit("signalReconnecting");
      room.emit(back);
      if (published) room.emit("localTrackPublished");
      await wait(30);
      expect(events()).toEqual(["1:media_active:", "2:reconnecting:network_lost", "3:media_active:"]);
      unbind();
      expect(room.count()).toBe(0);
    }
  });

  it("reports media_active after connecting when nothing is published or received", async () => {
    const { reporter, events } = recorder();
    const room = fakeRoom("connected");
    const unbind = bindCallLifecycleRoom(room, reporter, 5);
    await wait(30);
    expect(events()).toEqual(["1:media_active:listen_only"]);
    // A reconnect keeps the kind of media: still listen-only.
    room.emit("reconnecting");
    room.emit("reconnected");
    await wait(5);
    expect(events()).toEqual(["1:media_active:listen_only", "2:reconnecting:network_lost", "3:media_active:listen_only"]);
    // Real media later is reported again (the server clears listen_only);
    // repeats of either are still dropped.
    room.emit("localTrackPublished");
    room.emit("trackSubscribed", { kind: "video" });
    await reporter.report("first_video");
    expect(events()).toEqual([
      "1:media_active:listen_only",
      "2:reconnecting:network_lost",
      "3:media_active:listen_only",
      "4:media_active:",
      "5:first_video:",
    ]);
    room.emit("reconnecting");
    room.emit("reconnected");
    await wait(5);
    expect(events().slice(5)).toEqual(["6:reconnecting:network_lost", "7:media_active:"]);
    unbind();
    const second = recorder();
    const other = fakeRoom();
    const stop = bindCallLifecycleRoom(other, second.reporter, 5);
    other.emit("connected");
    other.emit("reconnecting");
    await wait(30);
    expect(second.events()).toEqual(["1:reconnecting:network_lost"]);
    stop();
  });

  it("creates a reporter only for a connection with a reservation", () => {
    const send = async () => undefined;
    expect(callReporterForConnection({ call: { id: "c" } }, send, () => false)).toBeUndefined();
    expect(callReporterForConnection({ call: { id: "c" }, deviceId: "d", participant: {} }, send, () => false)).toBeUndefined();
    expect(callReporterForConnection({ call: { id: "c" }, deviceId: "d", participant: { reservationId: "r" } }, undefined, () => false)).toBeUndefined();
    expect(callReporterForConnection({ call: { id: "c" }, deviceId: "d", participant: { reservationId: "r" } }, send, () => false)).toBeDefined();
  });

  it("reports app_closed when a call view unmounts for good, not on a remount", async () => {
    const { reporter, events } = recorder();
    const lifetime = createCallReporterLifetime();
    lifetime.mount(reporter);
    lifetime.unmount(reporter);
    lifetime.mount(reporter); // StrictMode remount
    await wait(5);
    expect(events()).toEqual([]);
    lifetime.unmount(reporter);
    await wait(5);
    expect(events()).toEqual(["1:left:app_closed"]);
  });
}
