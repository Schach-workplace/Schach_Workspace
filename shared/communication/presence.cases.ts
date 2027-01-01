// Connect 2.0 T025: presence and typing, run by the web and mobile suites
// against the same implementation, on a fake clock.
import type { RealtimeSocket } from "./realtime";

class ManualTimers {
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
}

class FakeSocket implements RealtimeSocket {
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code?: number }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  sent: Record<string, unknown>[] = [];
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {}
  server(frame: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify({ v: 2, ...frame }) });
  }
  drop(code = 1006) {
    this.onclose?.({ code });
  }
}

export function registerPresenceCases(
  it: any,
  expect: any,
  implementation: {
    presence: typeof import("./presence");
    realtime: typeof import("./realtime");
  },
) {
  const {
    ActivityMonitor,
    PresenceRoster,
    TYPING_TTL_MS,
    TYPING_REFRESH_MS,
    PRESENCE_IDLE_AFTER_MS,
    PRESENCE_ROSTER_MAX,
    TypingEmitter,
    TypingIndicators,
    aggregatePresence,
    clearAllPresence,
    followDraftTyping,
    presenceLabel,
    presenceStoresHoldingData,
    typingLabel,
  } = implementation.presence;

  const connect = () => {
    const timers = new ManualTimers();
    const sockets: FakeSocket[] = [];
    const connection = new implementation.realtime.RealtimeConnection({
      open: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      timers,
      now: () => timers.now,
      random: () => 0,
    });
    const socket = () => sockets[sockets.length - 1];
    return { connection, timers, sockets, socket };
  };

  it("T025.01: aggregates devices exactly like the gateway", () => {
    const cases: Array<[Parameters<typeof aggregatePresence>[0], string]> = [
      [[], "offline"],
      [[{ activity: "active" }], "online"],
      [[{ activity: "idle" }], "away"],
      [[{ activity: "background" }], "away"],
      [[{ activity: "idle" }, { activity: "background" }, { activity: "active" }], "online"],
      [[{ activity: "active" }, { activity: "idle", dnd: true }], "dnd"],
      [[{ activity: "active", dnd: true }, { activity: "background", inCall: true }], "in_call"],
    ];
    for (const [devices, want] of cases) expect([devices, aggregatePresence(devices)]).toEqual([devices, want]);
  });

  it("T025.01: device activity is active on input, idle after the timeout and background when hidden", () => {
    const timers = new ManualTimers();
    const reports: string[] = [];
    const monitor = new ActivityMonitor((a) => reports.push(a), timers);
    expect(reports).toEqual(["active"]);
    timers.advance(PRESENCE_IDLE_AFTER_MS - 1);
    monitor.input(); // input re-arms the timer without a new report
    timers.advance(PRESENCE_IDLE_AFTER_MS - 1);
    expect(reports).toEqual(["active"]);
    timers.advance(1);
    expect(reports).toEqual(["active", "idle"]);
    monitor.input();
    monitor.background();
    monitor.input(); // input while backgrounded does not count
    timers.advance(PRESENCE_IDLE_AFTER_MS * 2);
    expect(reports).toEqual(["active", "idle", "active", "background"]);
    monitor.foreground();
    expect(monitor.activity).toBe("active");
    monitor.dispose();
  });

  it("T025.03: typing indicators expire on the client clock and refresh on start", () => {
    const timers = new ManualTimers();
    const typing = new TypingIndicators({ timers, now: () => timers.now });
    const changes: string[] = [];
    typing.onChange((room: string) => changes.push(room));
    typing.apply({ conversationId: "r", userId: "alex", state: "start", ttlMs: TYPING_TTL_MS });
    timers.advance(1000);
    typing.apply({ conversationId: "r", userId: "sam", state: "start", ttlMs: TYPING_TTL_MS });
    expect(typing.typists("r")).toEqual(["alex", "sam"]);
    // Alex refreshes at 3 s: the indicator now ends at 9 s, not 6 s.
    timers.advance(2000);
    typing.apply({ conversationId: "r", userId: "alex", state: "start", ttlMs: TYPING_TTL_MS });
    timers.advance(3500); // t = 6.5 s
    expect(typing.typists("r")).toEqual(["alex", "sam"]);
    timers.advance(500); // t = 7 s: Sam's last start was at 1 s
    expect(typing.typists("r")).toEqual(["alex"]);
    timers.advance(2000); // t = 9 s
    expect(typing.typists("r")).toEqual([]);
    // A server TTL above the contract is capped; stop removes at once.
    typing.apply({ conversationId: "r", userId: "kim", state: "start", ttlMs: 600000 });
    timers.advance(TYPING_TTL_MS);
    expect(typing.typists("r")).toEqual([]);
    typing.apply({ conversationId: "r", userId: "kim", state: "start" });
    typing.apply({ conversationId: "r", userId: "kim", state: "stop" });
    expect(typing.typists("r")).toEqual([]);
    expect(changes.length).toBeGreaterThan(0);
    typing.dispose();
  });

  it("T025.03: the emitter starts once per refresh window and stops on send, clear and leave", () => {
    let now = 0;
    const sent: string[] = [];
    const emitter = new TypingEmitter((room: string, state: string) => sent.push(`${room}:${state}`), () => now);
    emitter.input("r", "H");
    now = 1000;
    emitter.input("r", "He");
    now = TYPING_REFRESH_MS - 1;
    emitter.input("r", "Hel");
    expect(sent).toEqual(["r:start"]);
    now = TYPING_REFRESH_MS;
    emitter.input("r", "Hell");
    expect(sent).toEqual(["r:start", "r:start"]);
    // The composer was emptied (message sent or text deleted).
    emitter.input("r", "");
    expect(sent).toEqual(["r:start", "r:start", "r:stop"]);
    emitter.stop("r"); // nothing to stop
    expect(sent.length).toBe(3);
    // A stop after the TTL would be redundant: the indicator already expired.
    emitter.input("r", "x");
    now += TYPING_TTL_MS;
    emitter.stop("r");
    expect(sent).toEqual(["r:start", "r:start", "r:stop", "r:start"]);
  });

  it("T025.03: following a draft turns body changes into typing and leaving into stop", () => {
    let now = 0;
    let body = "";
    const listeners = new Set<() => void>();
    const sent: string[] = [];
    const emitter = new TypingEmitter((room: string, state: string) => sent.push(`${room}:${state}`), () => now);
    const leave = followDraftTyping(
      (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      () => body,
      emitter,
      "r",
    );
    const write = (next: string) => {
      body = next;
      for (const l of [...listeners]) l();
    };
    write("Hi");
    write("Hi"); // another draft field changed: not typing
    now = 500;
    write("Hi!");
    expect(sent).toEqual(["r:start"]);
    write(""); // sent: the composer cleared the draft
    expect(sent).toEqual(["r:start", "r:stop"]);
    write("Next");
    leave();
    expect(sent).toEqual(["r:start", "r:stop", "r:start", "r:stop"]);
    expect(listeners.size).toBe(0);
  });

  it("T025.02: the roster is reference-counted, bounded, and snapshots replace what is visible", () => {
    const roster = new PresenceRoster();
    const changes: number[] = [];
    roster.onRosterChange(() => changes.push(roster.users().length));
    const a = roster.watch(["u1", "u2"]);
    const b = roster.watch(["u2", "u3"]);
    expect(roster.users()).toEqual(["u1", "u2", "u3"]);
    roster.apply({
      snapshot: true,
      users: [
        { userId: "u1", status: "online" },
        { userId: "u2", status: "offline", lastSeenAt: "2026-12-16T10:31:00Z" },
        { userId: "u3", status: "away" },
        { userId: "stranger", status: "online" },
      ],
    });
    expect(roster.get("u1")).toEqual({ status: "online" });
    expect(roster.get("u2")).toEqual({ status: "offline", lastSeenAt: "2026-12-16T10:31:00Z" });
    expect(roster.get("stranger")).toBeUndefined();
    // No longer visible (departed, blocked): forgotten.
    roster.apply({ users: [{ userId: "u3", status: "unknown" }] });
    expect(roster.get("u3")).toBeUndefined();
    // A snapshot that leaves someone out hides them.
    roster.apply({ snapshot: true, users: [{ userId: "u1", status: "dnd" }] });
    expect(roster.get("u2")).toBeUndefined();
    expect(roster.get("u1")).toEqual({ status: "dnd" });
    // Everybody who is not here has a time, and nobody who is here.
    for (const status of ["away", "dnd"] as const) {
      roster.apply({ users: [{ userId: "u1", status, lastSeenAt: "2026-12-16T10:31:00Z" }] });
      expect(roster.get("u1")).toEqual({ status, lastSeenAt: "2026-12-16T10:31:00Z" });
    }
    roster.apply({ users: [{ userId: "u1", status: "online", lastSeenAt: "2026-12-16T10:31:00Z" }] });
    expect(roster.get("u1")).toEqual({ status: "online" });
    b();
    expect(roster.users()).toEqual(["u1", "u2"]);
    a();
    a();
    expect(roster.users()).toEqual([]);
    expect(changes).toEqual([2, 3, 2, 0]);
    const many = Array.from({ length: PRESENCE_ROSTER_MAX + 50 }, (_, i) => `p${String(i).padStart(4, "0")}`);
    roster.watch(many);
    expect(roster.users().length).toBe(PRESENCE_ROSTER_MAX);
    roster.dispose();
  });

  it("T025: the socket re-sends device activity and roster after every hello and debounces roster changes", () => {
    const { connection, timers, socket } = connect();
    connection.setPresence({ activity: "active" });
    const stop = connection.watchPresence(["u1"]);
    expect(socket().sent).toEqual([]); // nothing before hello
    socket().server({ type: "hello", heartbeatMs: 25000 });
    expect(socket().sent).toEqual([
      { type: "subscribe", inbox: false, rooms: [] },
      { type: "presence", activity: "active", dnd: false, inCall: false },
      { type: "presence_subscribe", users: ["u1"] },
    ]);
    socket().sent = [];
    // A burst of roster changes is one presence_subscribe.
    const more = connection.watchPresence(["u2"]);
    connection.watchPresence(["u3"]);
    more();
    timers.advance(299);
    expect(socket().sent).toEqual([]);
    timers.advance(1);
    expect(socket().sent).toEqual([{ type: "presence_subscribe", users: ["u1", "u3"] }]);
    // Same activity is not re-sent; a change is.
    socket().sent = [];
    connection.setPresence({ activity: "active" });
    connection.setPresence({ activity: "idle", dnd: true });
    expect(socket().sent).toEqual([{ type: "presence", activity: "idle", dnd: true, inCall: false }]);
    // After a reconnect both are sent again.
    socket().drop(1012);
    timers.advance(10000);
    socket().server({ type: "hello" });
    expect(socket().sent.slice(1)).toEqual([
      { type: "presence", activity: "idle", dnd: true, inCall: false },
      { type: "presence_subscribe", users: ["u1", "u3"] },
    ]);
    stop();
    connection.close();
  });

  it("T026: the DND setting rides on presence and survives activity changes and reconnects", () => {
    const { connection, timers, socket } = connect();
    connection.setPresence({ activity: "active" });
    socket().server({ type: "hello" });
    socket().sent = [];
    connection.setDnd(true);
    expect(socket().sent).toEqual([{ type: "presence", activity: "active", dnd: true, inCall: false }]);
    connection.setDnd(true);
    connection.setPresence({ activity: "idle" });
    expect(socket().sent.at(-1)).toEqual({ type: "presence", activity: "idle", dnd: true, inCall: false });
    expect(socket().sent.length).toBe(2);
    socket().drop(1012);
    timers.advance(10000);
    socket().server({ type: "hello" });
    expect(socket().sent.at(-1)).toEqual({ type: "presence", activity: "idle", dnd: true, inCall: false });
    connection.setDnd(false);
    expect(socket().sent.at(-1)).toEqual({ type: "presence", activity: "idle", dnd: false, inCall: false });
    connection.close();
  });

  it("T025: typing frames reach the store, end on revocation and on a closed socket", () => {
    const { connection, timers, socket } = connect();
    socket().server({ type: "hello" });
    connection.sendTyping("r1", "start");
    expect(socket().sent.at(-1)).toEqual({ type: "typing", conversationId: "r1", state: "start" });
    socket().server({ type: "typing", conversationId: "r1", userId: "alex", state: "start", ttlMs: 6000 });
    socket().server({ type: "typing", conversationId: "r2", userId: "sam", state: "start", ttlMs: 6000 });
    socket().server({ type: "typing", conversationId: "r2", userId: "", state: "start" }); // malformed
    expect(connection.typing.typists("r1")).toEqual(["alex"]);
    socket().server({ type: "revoked", conversationId: "r1" });
    expect(connection.typing.typists("r1")).toEqual([]);
    expect(connection.typing.typists("r2")).toEqual(["sam"]);
    socket().drop(1006);
    expect(connection.typing.typists("r2")).toEqual([]);
    // Not open: nothing is sent.
    const before = socket().sent.length;
    connection.sendTyping("r1", "start");
    expect(socket().sent.length).toBe(before);
    timers.advance(60000);
    connection.close();
  });

  it("T025.04: presence frames update watched people, with last seen only while offline", () => {
    const { connection, socket } = connect();
    connection.watchPresence(["u1"]);
    socket().server({ type: "hello" });
    const changed: string[][] = [];
    connection.presence.onChange((users: string[]) => changed.push(users));
    socket().server({ type: "presence", snapshot: true, users: [{ userId: "u1", status: "offline", lastSeenAt: "2026-12-16T10:31:00Z" }] });
    expect(presenceLabel(connection.presence.get("u1"))).toMatch(/^Last seen /);
    socket().server({ type: "presence", users: [{ userId: "u1", status: "in_call" }] });
    expect(presenceLabel(connection.presence.get("u1"))).toBe("In a call");
    expect(changed).toEqual([["u1"], ["u1"]]);
    expect(presenceLabel(undefined)).toBe("");
    connection.close();
  });

  it("T018.02: a scope reset erases received presence and typing in every live store", () => {
    const { connection, socket } = connect();
    connection.watchPresence(["u1"]);
    socket().server({ type: "hello" });
    socket().server({ type: "presence", users: [{ userId: "u1", status: "online" }] });
    socket().server({ type: "typing", conversationId: "r", userId: "u1", state: "start" });
    expect(presenceStoresHoldingData()).toBeGreaterThan(0);
    clearAllPresence();
    expect(connection.presence.get("u1")).toBeUndefined();
    expect(connection.typing.typists("r")).toEqual([]);
    expect(presenceStoresHoldingData()).toBe(0);
    // The watched roster stays with its screen and is still sent.
    expect(connection.presence.users()).toEqual(["u1"]);
    connection.close();
  });

  it("T025 review: a lost socket forgets presence until the next snapshot, so nothing stale shows", () => {
    const { connection, timers, socket } = connect();
    connection.watchPresence(["u1"]);
    socket().server({ type: "hello" });
    socket().server({ type: "presence", snapshot: true, users: [{ userId: "u1", status: "online" }] });
    expect(connection.presence.get("u1")).toEqual({ status: "online" });
    const changed: string[][] = [];
    connection.presence.onChange((users: string[]) => changed.push(users));
    socket().drop(1006);
    expect(connection.status).toBe("closed");
    expect(connection.presence.get("u1")).toBeUndefined();
    expect(presenceLabel(connection.presence.get("u1"))).toBe("");
    expect(changed).toEqual([["u1"]]);
    // The next hello sends the roster again; its snapshot restores the status.
    timers.advance(60000);
    socket().server({ type: "hello" });
    expect(socket().sent.at(-1)).toEqual({ type: "presence_subscribe", users: ["u1"] });
    socket().server({ type: "presence", snapshot: true, users: [{ userId: "u1", status: "away" }] });
    expect(connection.presence.get("u1")).toEqual({ status: "away" });
    connection.close();
    // A connection that falls back to v1 never shows presence.
    const fallback = connect();
    fallback.connection.watchPresence(["u1"]);
    for (let i = 0; i < 3; i++) {
      fallback.socket().drop(1006);
      fallback.timers.advance(60000);
    }
    expect(fallback.connection.status).toBe("unavailable");
    expect(fallback.connection.presence.get("u1")).toBeUndefined();
    fallback.connection.close();
  });

  it("T025 review: a roster the server could not apply is sent again with a bounded backoff", () => {
    const { PRESENCE_ROSTER_RETRY_MS, PRESENCE_ROSTER_RETRIES } = implementation.presence;
    const { connection, timers, socket } = connect();
    connection.watchPresence(["u1"]);
    socket().server({ type: "hello" });
    socket().sent = [];
    const rosters = () => socket().sent.filter((f) => f.type === "presence_subscribe").length;
    socket().server({ type: "error", code: "presence_unavailable" });
    timers.advance(PRESENCE_ROSTER_RETRY_MS - 1);
    expect(rosters()).toBe(0);
    timers.advance(1);
    expect(socket().sent).toEqual([{ type: "presence_subscribe", users: ["u1"] }]);
    // Throttled before its snapshot arrived: sent again, backing off.
    socket().server({ type: "error", code: "rate_limited" });
    timers.advance(PRESENCE_ROSTER_RETRY_MS * 2);
    expect(rosters()).toBe(2);
    socket().server({ type: "error", code: "presence_unavailable" });
    timers.advance(PRESENCE_ROSTER_RETRY_MS * 4);
    expect(rosters()).toBe(3);
    // Bounded.
    socket().server({ type: "error", code: "presence_unavailable" });
    timers.advance(600000);
    expect(rosters()).toBe(PRESENCE_ROSTER_RETRIES);
    // Once a snapshot arrived, a rate_limited notice (e.g. from typing) sends nothing.
    socket().server({ type: "presence", snapshot: true, users: [{ userId: "u1", status: "online" }] });
    socket().server({ type: "error", code: "rate_limited" });
    timers.advance(600000);
    expect(rosters()).toBe(3);
    // A new roster has a new budget.
    connection.watchPresence(["u2"]);
    timers.advance(300);
    expect(rosters()).toBe(4);
    socket().server({ type: "error", code: "presence_unavailable" });
    timers.advance(PRESENCE_ROSTER_RETRY_MS);
    expect(rosters()).toBe(5);
    // A closed socket cancels a pending retry; the next hello sends the roster.
    const old = socket();
    old.server({ type: "error", code: "presence_unavailable" });
    old.drop(1006);
    const before = old.sent.length;
    timers.advance(PRESENCE_ROSTER_RETRY_MS * 8);
    expect(old.sent.length).toBe(before);
    expect(socket()).not.toBe(old);
    expect(socket().sent).toEqual([]);
    connection.close();
  });

  it("T025: typing labels stay short and never list a crowd", () => {
    expect(typingLabel([])).toBe("");
    expect(typingLabel(["Alex"])).toBe("Alex is typing…");
    expect(typingLabel(["Alex", "Sam"])).toBe("Alex and Sam are typing…");
    expect(typingLabel(["Alex", "Sam", "Kim"])).toBe("Several people are typing…");
  });
}
