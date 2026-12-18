// Shared behaviour of the realtime v2 client (T015), run by the web and
// mobile suites against the same implementation.
import type { RealtimeHint, RealtimeSocket } from "./realtime";

class FakeSocket implements RealtimeSocket {
  onopen: RealtimeSocket["onopen"] = null;
  onmessage: RealtimeSocket["onmessage"] = null;
  onclose: RealtimeSocket["onclose"] = null;
  onerror: RealtimeSocket["onerror"] = null;
  sent: Record<string, unknown>[] = [];
  closedWith?: number;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close(code?: number) {
    this.closedWith = code ?? 1000;
  }
  receive(frame: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify({ v: 2, ...frame }) });
  }
  drop(code = 1006) {
    this.onclose?.({ code });
  }
}

class FakeTimers {
  now = 0;
  private next = 1;
  private tasks = new Map<number, { at: number; fn: () => void }>();
  setTimeout = (fn: () => void, ms: number) => {
    const id = this.next++;
    this.tasks.set(id, { at: this.now + ms, fn });
    return id;
  };
  clearTimeout = (id: unknown) => {
    this.tasks.delete(id as number);
  };
  advance(ms: number) {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.tasks].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.tasks.delete(due[0]);
      this.now = due[1].at;
      due[1].fn();
    }
    this.now = end;
  }
  get pending() {
    return this.tasks.size;
  }
}

export function registerRealtimeCases(it: any, expect: any, implementation: typeof import("./realtime")) {
  const { RealtimeConnection, reconnectDelay } = implementation;
  const setup = (inbox = true, extra: Record<string, unknown> = {}) => {
    const sockets: FakeSocket[] = [];
    const timers = new FakeTimers();
    const connection = new RealtimeConnection({
      open: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      inbox,
      timers,
      random: () => 0.5,
      ...extra,
    });
    const hello = (heartbeatMs = 25000) => sockets.at(-1)!.receive({ type: "hello", protocol: 2, heartbeatMs });
    return { sockets, timers, connection, hello, socket: () => sockets.at(-1)! };
  };

  it("backs off exponentially with jitter up to a cap", () => {
    expect(reconnectDelay(0, () => 0)).toBe(500);
    expect(reconnectDelay(0, () => 1)).toBe(1000);
    expect(reconnectDelay(3, () => 0)).toBe(4000);
    expect(reconnectDelay(3, () => 1)).toBe(8000);
    expect(reconnectDelay(12, () => 0)).toBe(15000);
    expect(reconnectDelay(12, () => 1)).toBe(30000);
    for (let i = 0; i < 50; i++) {
      const delay = reconnectDelay(2);
      expect(delay).toBeGreaterThanOrEqual(2000);
      expect(delay).toBeLessThanOrEqual(4000);
    }
  });

  it("subscribes the inbox and open rooms after hello and delivers v1-shaped hints", () => {
    const { connection, hello, socket } = setup();
    const room: RealtimeHint[] = [];
    const all: RealtimeHint[] = [];
    connection.subscribe("a", (hint: RealtimeHint) => room.push(hint));
    connection.onHint((hint: RealtimeHint) => all.push(hint));
    expect(connection.status).toBe("connecting");
    hello();
    expect(connection.status).toBe("open");
    expect(socket().sent).toEqual([{ type: "subscribe", inbox: true, rooms: [{ id: "a" }] }]);
    socket().receive({ type: "ready", conversationId: "a", eventSequence: 3 });
    socket().receive({ type: "hint", conversationId: "a", eventId: "e4", eventSequence: 4, eventKind: "message_created" });
    socket().receive({ type: "hint", conversationId: "a", eventId: "e4", eventSequence: 4, eventKind: "message_created" });
    socket().receive({ type: "hint", conversationId: "b", eventId: "e9", eventSequence: 9, eventKind: "call_started" });
    expect(room).toEqual([
      { kind: "ready", conversationId: "a", eventSequence: 3 },
      { kind: "changed", conversationId: "a", eventId: "e4", eventSequence: 4, eventKind: "message_created" },
    ]);
    expect(all.map((hint) => [hint.conversationId, hint.kind, hint.eventKind])).toEqual([
      ["a", "ready", undefined],
      ["a", "changed", "message_created"],
      ["b", "changed", "call_started"],
    ]);
  });

  it("ignores frames that are not protocol v2", () => {
    const { connection, hello, socket } = setup();
    const seen: RealtimeHint[] = [];
    connection.subscribe("a", (hint: RealtimeHint) => seen.push(hint));
    hello();
    socket().onmessage?.({ data: JSON.stringify({ kind: "changed", conversationId: "a", eventSequence: 1 }) });
    socket().onmessage?.({ data: "not json" });
    expect(seen).toEqual([]);
  });

  it("answers server pings and closes a half-open socket after two silent heartbeats", () => {
    const { timers, hello, socket } = setup();
    hello(1000);
    socket().receive({ type: "ping" });
    expect(socket().sent.at(-1)).toEqual({ type: "pong" });
    timers.advance(6999);
    expect(socket().closedWith).toBeUndefined();
    timers.advance(1);
    expect(socket().closedWith).toBe(4000);
  });

  it("reconnects with backoff and resumes each room from its last applied sequence", () => {
    const { sockets, timers, connection, hello, socket } = setup();
    connection.subscribe("a", () => {});
    hello();
    socket().receive({ type: "ready", conversationId: "a", eventSequence: 3 });
    socket().receive({ type: "hint", conversationId: "a", eventId: "e4", eventSequence: 4, eventKind: "message_created" });
    socket().drop();
    expect(connection.status).toBe("closed");
    timers.advance(749);
    expect(sockets.length).toBe(1);
    timers.advance(1);
    expect(sockets.length).toBe(2);
    socket().drop();
    timers.advance(1499);
    expect(sockets.length).toBe(2);
    timers.advance(1);
    expect(sockets.length).toBe(3);
    hello();
    expect(socket().sent).toEqual([{ type: "subscribe", inbox: true, rooms: [{ id: "a", after: 4 }] }]);
    socket().receive({ type: "hint", conversationId: "a", eventId: "e5", eventSequence: 5, eventKind: "message_created" });
    socket().drop();
    // A successful hello resets the backoff.
    timers.advance(750);
    expect(sockets.length).toBe(4);
  });

  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  it("reports v2 as unavailable only when the probe says the server does not offer it", async () => {
    let probes = 0;
    const { sockets, timers, connection, socket } = setup(true, {
      probe: async () => {
        probes++;
        return "unsupported";
      },
    });
    const statuses: string[] = [];
    connection.onStatus((status: string) => statuses.push(status));
    socket().drop(1006);
    await flush();
    expect(probes).toBe(1);
    expect(connection.status).toBe("unavailable");
    expect(statuses).toEqual(["unavailable"]);
    timers.advance(120000);
    expect(sockets.length).toBe(1);
  });

  it("retries v2 with backoff after a transient failure before hello", async () => {
    const verdicts = ["retry", "error", "retry"];
    const { sockets, timers, connection, hello, socket } = setup(true, {
      probe: async () => {
        const verdict = verdicts.shift();
        if (verdict === "error") throw new Error("offline");
        return verdict;
      },
    });
    const statuses: string[] = [];
    connection.onStatus((status: string) => statuses.push(status));
    socket().drop(1006);
    await flush();
    expect(connection.status).toBe("connecting");
    timers.advance(749);
    expect(sockets.length).toBe(1);
    timers.advance(1);
    expect(sockets.length).toBe(2);
    // A failed probe is transient too.
    socket().drop(1006);
    await flush();
    timers.advance(1500);
    expect(sockets.length).toBe(3);
    socket().drop(1006);
    await flush();
    timers.advance(3000);
    expect(sockets.length).toBe(4);
    hello();
    expect(connection.status).toBe("open");
    expect(statuses).not.toContain("unavailable");
  });

  it("falls back to v1 when an open socket is closed and the server no longer offers v2 (T056 kill switch)", async () => {
    // The server closes every socket with 1012 at the same moment; each
    // client reconnects at its own jittered time, so the probes are spread too.
    const probedAt: number[] = [];
    for (const random of [0, 0.5, 1]) {
      let probes = 0;
      const { sockets, timers, connection, hello, socket } = setup(true, {
        random: () => random,
        probe: async () => {
          probes++;
          probedAt.push(timers.now);
          return "unsupported";
        },
      });
      const statuses: string[] = [];
      hello();
      connection.onStatus((status: string) => statuses.push(status));
      socket().drop(1012);
      await flush();
      // Nothing is asked at the moment of the close.
      expect(probes).toBe(0);
      expect(connection.status).toBe("closed");
      timers.advance(5000);
      expect(sockets.length).toBe(2);
      socket().drop(1006);
      await flush();
      expect(probes).toBe(1);
      expect(connection.status).toBe("unavailable");
      expect(statuses[statuses.length - 1]).toBe("unavailable");
      timers.advance(600000);
      expect(sockets.length).toBe(2);
      expect(timers.pending).toBe(0);
    }
    expect(probedAt.length).toBe(3);
  });

  it("after an open socket, keeps reconnecting while the probe is transient, fails or hangs", async () => {
    const verdicts = ["retry", "error", "hang", "retry"];
    const { sockets, timers, connection, hello, socket } = setup(true, {
      probe: () => {
        const verdict = verdicts.shift();
        if (verdict === "error") return Promise.reject(new Error("offline"));
        if (verdict === "hang") return new Promise<string>(() => {});
        return Promise.resolve(verdict);
      },
    });
    hello();
    socket().drop(1006);
    for (let i = 2; i <= 5; i++) {
      timers.advance(45000);
      await flush();
      expect(sockets.length).toBe(i);
      socket().drop(1006);
      await flush();
      expect(connection.status).toBe("closed");
    }
    timers.advance(45000);
    hello();
    expect(connection.status).toBe("open");
    connection.close();
    expect(timers.pending).toBe(0);
  });

  it("without a probe, gives up on v2 only after repeated failures before any hello", () => {
    const { sockets, timers, connection, socket } = setup();
    socket().drop(1006);
    expect(connection.status).toBe("connecting");
    timers.advance(750);
    socket().drop(1006);
    timers.advance(1500);
    expect(sockets.length).toBe(3);
    socket().drop(1006);
    expect(connection.status).toBe("unavailable");
    timers.advance(120000);
    expect(sockets.length).toBe(3);
  });

  it("spreads reconnects over a few seconds after a server drain", () => {
    for (const [random, delay] of [
      [0, 500],
      [0.5, 2750],
      [1, 5000],
    ]) {
      const { sockets, timers, hello, socket } = setup(true, { random: () => random });
      hello();
      socket().drop(1001);
      timers.advance(delay - 1);
      expect(sockets.length).toBe(1);
      timers.advance(1);
      expect(sockets.length).toBe(2);
      // The drain delay does not reset the backoff for a failing restart.
      socket().drop(1006);
      timers.advance(reconnectDelay(1, () => random) - 1);
      expect(sockets.length).toBe(2);
      timers.advance(1);
      expect(sockets.length).toBe(3);
    }
  });

  it("treats an authority-outage close (1012, no revoked frame) as a drain: spread reconnect, no refetch", () => {
    // T018 N1: when the server cannot confirm access (database outage) it
    // closes every socket with 1012. Clients must not all re-read every room
    // and reconnect at once against the recovering database.
    const { sockets, timers, connection, hello, socket } = setup();
    const a: RealtimeHint[] = [];
    const all: RealtimeHint[] = [];
    connection.subscribe("a", (hint: RealtimeHint) => a.push(hint));
    connection.onHint((hint: RealtimeHint) => all.push(hint));
    hello();
    socket().receive({ type: "ready", conversationId: "a", eventSequence: 7 });
    const before = { a: a.length, all: all.length };
    socket().drop(1012);
    expect(connection.status).toBe("closed");
    expect(a.slice(before.a).some((hint) => hint.kind === "refetch_required")).toBe(false);
    expect(all.slice(before.all).some((hint) => hint.kind === "refetch_required")).toBe(false);
    // random 0.5 spreads the first reconnect to 2.75 s, not the 0.5–1 s of a reset backoff.
    timers.advance(2749);
    expect(sockets.length).toBe(1);
    timers.advance(1);
    expect(sockets.length).toBe(2);
    hello();
    // The cursor survives: the room resumes instead of being re-read.
    expect(socket().sent).toEqual([{ type: "subscribe", inbox: true, rooms: [{ id: "a", after: 7 }] }]);
  });

  it("turns a connection-wide refetch, a revoked room and a policy close into per-room refetches", () => {
    const { sockets, timers, connection, hello, socket } = setup();
    const a: RealtimeHint[] = [];
    const b: RealtimeHint[] = [];
    connection.subscribe("a", (hint: RealtimeHint) => a.push(hint));
    connection.subscribe("b", (hint: RealtimeHint) => b.push(hint));
    hello();
    socket().receive({ type: "ready", conversationId: "a", eventSequence: 7 });
    socket().receive({ type: "refetch_required" });
    expect(a.at(-1)).toEqual({ kind: "refetch_required", conversationId: "a" });
    expect(b.at(-1)).toEqual({ kind: "refetch_required", conversationId: "b" });
    socket().receive({ type: "revoked", conversationId: "b" });
    expect(b.length).toBe(2);
    expect(b.at(-1)).toEqual({ kind: "refetch_required", conversationId: "b" });
    socket().drop(1008);
    expect(a.at(-1)).toEqual({ kind: "refetch_required", conversationId: "a" });
    timers.advance(1000);
    expect(sockets.length).toBe(2);
    hello();
    // After a refetch nothing is resumed from a stale cursor.
    expect(socket().sent).toEqual([{ type: "subscribe", inbox: true, rooms: [{ id: "a" }, { id: "b" }] }]);
  });

  it("subscribes and unsubscribes rooms on an open socket", () => {
    const { connection, hello, socket } = setup(false);
    hello();
    expect(socket().sent).toEqual([{ type: "subscribe", inbox: false, rooms: [] }]);
    const first = connection.subscribe("c", () => {});
    const second = connection.subscribe("c", () => {});
    expect(socket().sent.at(-1)).toEqual({ type: "subscribe", rooms: [{ id: "c" }] });
    first();
    expect(socket().sent.length).toBe(2);
    second();
    expect(socket().sent.at(-1)).toEqual({ type: "unsubscribe", rooms: [{ id: "c" }] });
  });

  it("passes on live caption hints and ignores malformed ones (T045)", () => {
    const { connection, hello, socket } = setup();
    hello();
    const seen: unknown[] = [];
    const stop = connection.onCaption((caption) => seen.push(caption));
    socket().receive({ type: "captions", conversationId: "a", callId: "call", sequence: 7 });
    socket().receive({ type: "captions", conversationId: "a", callId: "call" });
    socket().receive({ type: "captions", conversationId: "a", sequence: 8 });
    stop();
    socket().receive({ type: "captions", conversationId: "a", callId: "call", sequence: 9 });
    expect(seen).toEqual([{ conversationId: "a", callId: "call", sequence: 7 }]);
  });

  it("stops for good when closed by the client", () => {
    const { sockets, timers, connection, hello, socket } = setup();
    hello();
    connection.close();
    expect(connection.status).toBe("closed");
    expect(socket().closedWith).toBe(1000);
    socket().drop();
    timers.advance(120000);
    expect(sockets.length).toBe(1);
    expect(timers.pending).toBe(0);
  });

  it("T033: call_moved frames reach their listeners only when well formed", () => {
    const { connection, hello, socket } = setup();
    const seen: unknown[] = [];
    const stop = connection.onCallMoved((moved) => seen.push(moved));
    hello();
    socket().receive({ type: "call_moved", callId: "c1", deviceId: "web", deviceEpoch: 3 });
    socket().receive({ type: "call_moved", callId: "c1", deviceId: "", deviceEpoch: 3 });
    socket().receive({ type: "call_moved", callId: "c1", deviceId: "web", deviceEpoch: "x" });
    socket().receive({ type: "call_moved", callId: "c1", deviceId: "web", deviceEpoch: 0 });
    socket().receive({ type: "call_moved", deviceId: "web", deviceEpoch: 4 });
    expect(seen).toEqual([{ callId: "c1", deviceId: "web", deviceEpoch: 3 }]);
    stop();
    socket().receive({ type: "call_moved", callId: "c1", deviceId: "web", deviceEpoch: 5 });
    expect(seen.length).toBe(1);
  });
}
