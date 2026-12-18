// Connect 2.0 T017: delivery receipts and read sync, run by the web and
// mobile suites against the same implementation.
import type { RealtimeSocket, RealtimeSync } from "./realtime";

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
  async advance(ms: number) {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.tasks].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.tasks.delete(due[0]);
      this.now = due[1].at;
      due[1].fn();
      await settle();
    }
    this.now = end;
    await settle();
  }
}

async function settle() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

export function registerReceiptCases(
  it: any,
  expect: any,
  implementation: { receipts: typeof import("./receipts"); realtime: typeof import("./realtime") },
) {
  const {
    ReceiptReporter,
    SEEN_BY_MAX_MEMBERS,
    messageReceipt,
    parseReceipts,
    readEligible,
    receiptLabel,
    seenByEligible,
    syncChanges,
  } = implementation.receipts;

  const reporter = (fail?: (update: unknown) => unknown) => {
    const timers = new ManualTimers();
    const sent: Record<string, unknown>[] = [];
    const r = new ReceiptReporter(
      async (update) => {
        sent.push({ ...update });
        const error = fail?.(update);
        if (error) throw error;
      },
      { intervalMs: 1000, timers, now: () => timers.now },
    );
    return { r, timers, sent };
  };

  it("T017.01: sends each room's watermark once, monotonic and coalesced", async () => {
    const { r, timers, sent } = reporter();
    r.note("room", { applied: 3 });
    await timers.advance(0);
    expect(sent).toEqual([{ conversationId: "room", applied: 3 }]);
    // Lower and equal values are never sent.
    r.note("room", { applied: 2 });
    r.note("room", { applied: 3 });
    await timers.advance(500);
    expect(sent.length).toBe(1);
    // A burst inside the interval becomes one request with the maximum.
    r.note("room", { applied: 4 });
    r.note("room", { applied: 6 });
    r.note("room", { applied: 5 });
    await timers.advance(499);
    expect(sent.length).toBe(1);
    await timers.advance(1);
    expect(sent[1]).toEqual({ conversationId: "room", applied: 6 });
    expect(r.known("room")).toEqual({ applied: 6, read: 0 });
    // Rooms are independent.
    r.note("other", { applied: 1 });
    await timers.advance(0);
    expect(sent[2]).toEqual({ conversationId: "other", applied: 1 });
    r.dispose();
  });

  it("T017.02: a read carries the applied watermark; delivery alone never sends a read", async () => {
    const { r, timers, sent } = reporter();
    r.note("room", { applied: 9 });
    await timers.advance(0);
    expect(sent[0]).toEqual({ conversationId: "room", applied: 9 });
    expect(sent[0]).not.toHaveProperty("read");
    r.note("room", { read: 4 });
    await timers.advance(1000);
    expect(sent[1]).toEqual({ conversationId: "room", read: 4 });
    r.note("room", { read: 12 });
    await timers.advance(1000);
    expect(sent[2]).toEqual({ conversationId: "room", applied: 12, read: 12 });
    r.dispose();
  });

  it("QA-017-02: a rejected watermark is dropped; transient failures retry with backoff", async () => {
    let mode: "reject" | "network" | "ok" = "reject";
    const { r, timers, sent } = reporter(() =>
      mode === "reject" ? Object.assign(new Error("out of range"), { status: 422 }) : mode === "network" ? new Error("offline") : undefined,
    );
    r.note("room", { read: 99 });
    await timers.advance(10000);
    expect(sent.length).toBe(1);
    expect(r.known("room")).toEqual({ applied: 0, read: 0 });
    mode = "network";
    r.note("room", { read: 2 });
    await timers.advance(0);
    expect(sent.length).toBe(2);
    mode = "ok";
    await timers.advance(1999);
    expect(sent.length).toBe(2);
    await timers.advance(1);
    expect(sent.length).toBe(3);
    expect(r.known("room")).toEqual({ applied: 2, read: 2 });
    r.dispose();
  });

  it("T017.03: seen-by only for DMs and small groups", () => {
    expect(SEEN_BY_MAX_MEMBERS).toBe(8);
    expect(seenByEligible({ kind: "dm" }, 2)).toBe(true);
    expect(seenByEligible({ kind: "group" }, 8)).toBe(true);
    expect(seenByEligible({ kind: "group" }, 9)).toBe(false);
    expect(seenByEligible({ kind: "channel" }, 2)).toBe(false);
    expect(seenByEligible({ kind: "channel", public: true }, 2)).toBe(false);
    expect(seenByEligible(null, 2)).toBe(false);
  });

  it("T017.03: receipt states and labels for the viewer's own messages", () => {
    const view = parseReceipts({
      available: true,
      hidden: 0,
      members: [
        { userId: "ana", read: 5, delivered: 7 },
        { userId: "ben", read: 3, delivered: 3 },
        { userId: "bad", read: "x", delivered: 1 },
      ],
    });
    expect(view.members.map((m) => m.userId)).toEqual(["ana", "ben"]);
    const name = (id: string) => ({ ana: "Ana", ben: "Ben" })[id] ?? id;
    expect(receiptLabel(messageReceipt(view, 3), "group", name)).toBe("Seen by everyone");
    expect(receiptLabel(messageReceipt(view, 5), "group", name)).toBe("Seen by Ana");
    expect(receiptLabel(messageReceipt(view, 7), "group", name)).toBe("Delivered");
    expect(receiptLabel(messageReceipt(view, 8), "group", name)).toBe("Sent");
    const dm = parseReceipts({ available: true, members: [{ userId: "ana", read: 2, delivered: 1 }] });
    // Delivered is never below read.
    expect(dm.members[0].delivered).toBe(2);
    expect(receiptLabel(messageReceipt(dm, 2), "dm", name)).toBe("Seen");
    // Unavailable (channel, large group, opted out) shows nothing.
    for (const raw of [{ available: false, reason: "opted_out", members: [] }, { available: true }, null, "nope"]) {
      expect(messageReceipt(parseReceipts(raw), 1)).toBeNull();
    }
    expect(parseReceipts({ available: false, reason: "channel", members: [] }).reason).toBe("channel");
  });

  it("T017.03: never claims everyone while opted-out participants are hidden", () => {
    const name = (id: string) => ({ ana: "Ana", ben: "Ben" })[id] ?? id;
    const members = [
      { userId: "ana", read: 5, delivered: 5 },
      { userId: "ben", read: 5, delivered: 5 },
    ];
    const all = parseReceipts({ available: true, hidden: 0, members });
    expect(all.hidden).toBe(0);
    expect(receiptLabel(messageReceipt(all, 5), "group", name)).toBe("Seen by everyone");
    // One more participant opted out: the listed ones are not everyone.
    const hidden = parseReceipts({ available: true, hidden: 1, members });
    expect(messageReceipt(hidden, 5)?.everyone).toBe(false);
    expect(receiptLabel(messageReceipt(hidden, 5), "group", name)).toBe("Seen by Ana, Ben");
    // Unknown (missing or invalid) counts as hidden: names, not "everyone".
    for (const value of [undefined, -1, "2", 1.5]) {
      const unknown = parseReceipts({ available: true, hidden: value, members });
      expect(unknown.hidden).toBeUndefined();
      expect(receiptLabel(messageReceipt(unknown, 5), "group", name)).toBe("Seen by Ana, Ben");
    }
  });

  it("QA-017-02: a rejection drops only the values it carried, not ones noted in flight", async () => {
    const timers = new ManualTimers();
    const sent: Record<string, unknown>[] = [];
    let answer: ((error?: unknown) => void) | null = null;
    const r = new ReceiptReporter(
      (update) => {
        sent.push({ ...update });
        return new Promise<void>((resolve, reject) => {
          answer = (error) => (error ? reject(error) : resolve());
        });
      },
      { intervalMs: 1000, timers, now: () => timers.now },
    );
    const reject = () => answer!(Object.assign(new Error("out of range"), { status: 422 }));
    // An applied value beyond head is in flight; a valid read is noted.
    r.note("room", { applied: 99 });
    await timers.advance(0);
    expect(sent).toEqual([{ conversationId: "room", applied: 99 }]);
    r.note("room", { read: 3 });
    reject();
    await timers.advance(0);
    await timers.advance(1000);
    // The read survives, and still carries the applied value it implies.
    expect(sent[1]).toEqual({ conversationId: "room", applied: 3, read: 3 });
    answer!();
    await timers.advance(0);
    expect(r.known("room")).toEqual({ applied: 3, read: 3 });
    // A higher value of the same key noted in flight is kept too.
    r.note("room", { applied: 5 });
    await timers.advance(1000);
    expect(sent[2]).toEqual({ conversationId: "room", applied: 5 });
    r.note("room", { applied: 7 });
    reject();
    await timers.advance(0);
    await timers.advance(1000);
    expect(sent[3]).toEqual({ conversationId: "room", applied: 7 });
    answer!();
    await timers.advance(0);
    expect(r.known("room")).toEqual({ applied: 7, read: 3 });
    r.dispose();
  });

  it("T017.02: only an actually viewed room counts as read", () => {
    expect(readEligible({ visible: true, focused: true, atLatest: true })).toBe(true);
    expect(readEligible({ visible: false, focused: true, atLatest: true })).toBe(false);
    expect(readEligible({ visible: true, focused: false, atLatest: true })).toBe(false);
    expect(readEligible({ visible: true, focused: true, atLatest: false })).toBe(false);
  });

  it("T017.04: sync frames reach listeners and say which refetch is needed", () => {
    const sockets: { onmessage: RealtimeSocket["onmessage"] }[] = [];
    const connection = new implementation.realtime.RealtimeConnection({
      open: () => {
        const socket: RealtimeSocket = { onopen: null, onmessage: null, onclose: null, onerror: null, send() {}, close() {} };
        sockets.push(socket);
        return socket;
      },
      timers: { setTimeout: () => 0, clearTimeout() {} },
    });
    const seen: RealtimeSync[] = [];
    const stop = connection.onSync((sync) => seen.push(sync));
    const receive = (frame: Record<string, unknown>) => sockets[0].onmessage?.({ data: JSON.stringify({ v: 2, ...frame }) });
    receive({ type: "hello", heartbeatMs: 1000 });
    receive({ type: "sync", readRevision: 2, receiptRevision: 0 });
    receive({ type: "sync", readRevision: "x", receiptRevision: 1 });
    receive({ type: "sync", readRevision: 2, receiptRevision: 1 });
    expect(seen).toEqual([
      { readRevision: 2, receiptRevision: 0 },
      { readRevision: 2, receiptRevision: 1 },
    ]);
    expect(connection.sync).toEqual({ readRevision: 2, receiptRevision: 1 });
    expect(syncChanges(null, seen[0])).toEqual({ read: true, receipts: true });
    expect(syncChanges(seen[0], seen[1])).toEqual({ read: false, receipts: true });
    expect(syncChanges(seen[1], { readRevision: 3, receiptRevision: 1 })).toEqual({ read: true, receipts: false });
    stop();
    receive({ type: "sync", readRevision: 9, receiptRevision: 9 });
    expect(seen.length).toBe(2);
    connection.close();
  });
}
