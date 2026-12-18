// Connect 2.0 T017: delivery receipts and read sync, shared by web and mobile.
//
// Three states stay apart:
// - delivered: this device applied messages up to a sequence (the device
//   applied watermark). It never marks anything read.
// - read: the room was actually viewed (visible, focused, foreground, at the
//   newest message). Unread counts derive from it.
// - inbox ack: acknowledging a notification. It is neither of the above.
//
// Watermarks are monotonic and coalesced per room: one request per room at
// most every intervalMs, carrying the highest values seen; lower or repeated
// values are never sent.

/** Largest group (active members, viewer included) that shows seen-by (T017.03). */
export const SEEN_BY_MAX_MEMBERS = 8;

export interface SeenByMember {
  userId: string;
  read: number;
  delivered: number;
}

/** GET /conversations/{id}/receipts. */
export interface ReceiptsView {
  available: boolean;
  /** "channel" | "group_too_large" | "opted_out" | "blocked" when unavailable. */
  reason?: string;
  members: SeenByMember[];
  /**
   * Older servers can omit participants with legacy receipt preferences.
   * When the count is absent, "everyone" is never claimed.
   */
  hidden?: number;
}

/**
 * Whether a room can show seen-by at all. The server decides; clients use it
 * to skip a request that would answer "unavailable".
 */
export function seenByEligible(
  room: { kind?: string; public?: boolean } | null | undefined,
  activeMembers: number,
): boolean {
  if (!room || room.public) return false;
  if (room.kind === "dm") return true;
  return room.kind === "group" && activeMembers > 0 && activeMembers <= SEEN_BY_MAX_MEMBERS;
}

/** Reads a receipts response defensively: anything unexpected is unavailable. */
export function parseReceipts(raw: unknown): ReceiptsView {
  const value = raw as { available?: unknown; reason?: unknown; members?: unknown; hidden?: unknown } | null;
  if (!value || value.available !== true || !Array.isArray(value.members))
    return { available: false, reason: typeof value?.reason === "string" ? value.reason : "unavailable", members: [] };
  const members: SeenByMember[] = [];
  for (const row of value.members as unknown[]) {
    const m = row as { userId?: unknown; read?: unknown; delivered?: unknown } | null;
    if (!m || typeof m.userId !== "string" || !Number.isSafeInteger(m.read) || !Number.isSafeInteger(m.delivered)) continue;
    const read = Math.max(0, m.read as number);
    members.push({ userId: m.userId, read, delivered: Math.max(read, m.delivered as number) });
  }
  const hidden = Number.isSafeInteger(value.hidden) && (value.hidden as number) >= 0 ? (value.hidden as number) : undefined;
  return hidden === undefined ? { available: true, members } : { available: true, members, hidden };
}

export type ReceiptState = "sent" | "delivered" | "seen";

export interface MessageReceipt {
  state: ReceiptState;
  /** Participants who read the message, in server order. */
  seenBy: string[];
  /**
   * True only when every other participant read it: all listed participants
   * did and none is hidden by an opt-out.
   */
  everyone: boolean;
}

/** The receipt of one of the viewer's own messages, or null when none may be shown. */
export function messageReceipt(view: ReceiptsView | null | undefined, sequence: number): MessageReceipt | null {
  if (!view?.available || !view.members.length || !Number.isSafeInteger(sequence) || sequence < 1) return null;
  const seenBy = view.members.filter((m) => m.read >= sequence).map((m) => m.userId);
  if (seenBy.length)
    return { state: "seen", seenBy, everyone: view.hidden === 0 && seenBy.length === view.members.length };
  const delivered = view.members.some((m) => m.delivered >= sequence);
  return { state: delivered ? "delivered" : "sent", seenBy: [], everyone: false };
}

/** Short visible label: "Seen", "Seen by Ana, Ben", "Delivered" or "Sent". */
export function receiptLabel(receipt: MessageReceipt | null, kind: string | undefined, name: (userId: string) => string): string {
  if (!receipt) return "";
  if (receipt.state === "delivered") return "Delivered";
  if (receipt.state === "sent") return "Sent";
  if (kind === "dm") return "Seen";
  if (receipt.everyone && receipt.seenBy.length > 1) return "Seen by everyone";
  return "Seen by " + receipt.seenBy.map(name).join(", ");
}

/**
 * A room counts as read only when the person can actually see it: the room
 * is open and visible, the window or app is focused and in the foreground,
 * and the newest message is in view. Receiving or storing a message (delivery)
 * never qualifies.
 */
export function readEligible(view: { visible: boolean; focused: boolean; atLatest: boolean }): boolean {
  return view.visible && view.focused && view.atLatest;
}

export interface ReceiptWatermarks {
  applied?: number;
  read?: number;
}

export interface ReceiptUpdate extends ReceiptWatermarks {
  conversationId: string;
}

interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const defaultTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

interface RoomState {
  sent: { applied: number; read: number };
  pending: { applied: number; read: number };
  lastSentAt: number;
  inFlight: boolean;
  timer?: unknown;
  failures: number;
}

/** Errors the server gave a final answer to (validation, access): not retried. */
function finalError(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

const MAX_RETRIES = 3;

/**
 * Coalesces watermarks per room and sends each advance once (T017.01/.04).
 * send() posts one room's highest values; it may resolve with the server's
 * current values, which then become the known state.
 */
export class ReceiptReporter {
  private readonly rooms = new Map<string, RoomState>();
  private readonly timers: Timers;
  private readonly now: () => number;
  private readonly intervalMs: number;
  private disposed = false;

  constructor(
    private readonly send: (update: ReceiptUpdate) => Promise<ReceiptWatermarks | void>,
    options: { intervalMs?: number; timers?: Timers; now?: () => number } = {},
  ) {
    this.timers = options.timers ?? defaultTimers;
    this.now = options.now ?? (() => Date.now());
    this.intervalMs = options.intervalMs ?? 1000;
  }

  /** Records watermarks; only values above what was sent or queued count. */
  note(conversationId: string, values: ReceiptWatermarks): void {
    if (this.disposed || !conversationId) return;
    const room = this.room(conversationId);
    let changed = false;
    for (const key of ["applied", "read"] as const) {
      const value = values[key];
      if (value === undefined || !Number.isSafeInteger(value) || value < 0) continue;
      if (value > Math.max(room.sent[key], room.pending[key])) {
        room.pending[key] = value;
        changed = true;
      }
    }
    // A device that read a message has applied it.
    if (room.pending.read > Math.max(room.sent.applied, room.pending.applied)) {
      room.pending.applied = room.pending.read;
      changed = true;
    }
    if (changed) this.schedule(conversationId, room);
  }

  /** The highest values the server confirmed or this device sent. */
  known(conversationId: string): { applied: number; read: number } {
    const room = this.rooms.get(conversationId);
    return room ? { ...room.sent } : { applied: 0, read: 0 };
  }

  /** Forgets a room (after losing access or switching identity). */
  forget(conversationId: string): void {
    const room = this.rooms.get(conversationId);
    if (room?.timer !== undefined) this.timers.clearTimeout(room.timer);
    this.rooms.delete(conversationId);
  }

  dispose(): void {
    this.disposed = true;
    for (const id of [...this.rooms.keys()]) this.forget(id);
  }

  private room(id: string): RoomState {
    let room = this.rooms.get(id);
    if (!room) {
      room = { sent: { applied: 0, read: 0 }, pending: { applied: 0, read: 0 }, lastSentAt: -Infinity, inFlight: false, failures: 0 };
      this.rooms.set(id, room);
    }
    return room;
  }

  private due(room: RoomState): boolean {
    return room.pending.applied > room.sent.applied || room.pending.read > room.sent.read;
  }

  private schedule(id: string, room: RoomState, delay?: number) {
    if (this.disposed || room.inFlight || room.timer !== undefined || !this.due(room)) return;
    const wait = delay ?? Math.max(0, room.lastSentAt + this.intervalMs - this.now());
    room.timer = this.timers.setTimeout(() => {
      room.timer = undefined;
      void this.flush(id);
    }, wait);
  }

  /** Sends one room's pending advance now (tests, page hide). */
  async flush(id: string): Promise<void> {
    const room = this.rooms.get(id);
    if (!room || this.disposed || room.inFlight || !this.due(room)) return;
    if (room.timer !== undefined) {
      this.timers.clearTimeout(room.timer);
      room.timer = undefined;
    }
    const update: ReceiptUpdate = { conversationId: id };
    if (room.pending.applied > room.sent.applied) update.applied = room.pending.applied;
    if (room.pending.read > room.sent.read) update.read = room.pending.read;
    room.inFlight = true;
    room.lastSentAt = this.now();
    try {
      const result = await this.send(update);
      room.failures = 0;
      room.sent.applied = Math.max(room.sent.applied, update.applied ?? 0, result?.applied ?? 0);
      room.sent.read = Math.max(room.sent.read, update.read ?? 0, result?.read ?? 0);
    } catch (e) {
      if (finalError(e) || ++room.failures > MAX_RETRIES) {
        // Rejected (out of range, no access): drop the values that were
        // sent, for good. A higher value noted while the request was in
        // flight was not part of it and is kept.
        room.failures = 0;
        for (const key of ["applied", "read"] as const) {
          const sent = update[key];
          if (sent !== undefined && room.pending[key] <= sent) room.pending[key] = room.sent[key];
        }
        // A kept read still implies this device applied it.
        if (room.pending.read > Math.max(room.sent.applied, room.pending.applied))
          room.pending.applied = room.pending.read;
      }
    } finally {
      room.inFlight = false;
    }
    if (this.rooms.get(id) !== room) return;
    this.schedule(id, room, room.failures ? this.intervalMs * 2 ** room.failures : undefined);
  }
}

/** Which refetches a gateway sync frame calls for, compared with the last one. */
export function syncChanges(
  last: { readRevision: number; receiptRevision: number } | null,
  next: { readRevision: number; receiptRevision: number },
): { read: boolean; receipts: boolean } {
  if (!last) return { read: true, receipts: true };
  return { read: next.readRevision > last.readRevision, receipts: next.receiptRevision > last.receiptRevision };
}
