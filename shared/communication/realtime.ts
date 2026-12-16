// Realtime v2 client (Connect 2.0 T015.01/.02), shared by web and mobile.
//
// One socket per company and device multiplexes the inbox (every room the
// user belongs to) and the rooms a screen has open. The server authorizes
// every subscription and re-checks every hint; hints carry IDs and kinds
// only. Listeners receive the same hint shape as the v1 per-conversation
// stream ({kind: "ready" | "changed" | "refetch_required", conversationId,
// eventId, eventSequence, eventKind}), so existing handlers apply unchanged.
//
// Resilience: application heartbeat (the server pings; silence for two
// intervals closes the socket), reconnect with exponential backoff and
// jitter, and resume from the last applied sequence per room. After a server
// drain (close 1001/1012) the first reconnect is spread over a few seconds so
// clients do not return together; the server also uses 1012 when it fails
// closed because it cannot confirm access (database outage, T018), so that
// close keeps room cursors and does not refetch. Only 1008 (revocation)
// refetches everything. v2 is reported "unavailable" (callers then
// use the v1 stream) only on a definitive signal: the probe reports that the
// server does not offer it (404 when disabled or on an older server). A
// transient failure before hello (network, restart) is retried with backoff;
// without a probe, three consecutive failures before any hello count as
// definitive.
import { REALTIME_PROTOCOL_VERSION } from "./events";

export interface RealtimeSocket {
  onopen: ((event?: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code?: number }) => void) | null;
  onerror: ((event?: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface RealtimeHint {
  kind: "ready" | "changed" | "refetch_required";
  conversationId: string;
  eventId?: string;
  eventSequence?: number;
  eventKind?: string;
  /** A room reached through the inbox subscription rather than an open screen. */
  inbox?: boolean;
}

/**
 * T017.04: the user's read state (readRevision) or the receipts they may see
 * (receiptRevision) changed on some device. No room or position is named;
 * clients re-read unread summaries and seen-by over HTTP.
 */
export interface RealtimeSync {
  readRevision: number;
  receiptRevision: number;
}

export type RealtimeStatus = "connecting" | "open" | "closed" | "unavailable";

/** A probe's answer after a socket failed before hello. */
export type RealtimeProbeVerdict = "unsupported" | "retry";

interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface RealtimeOptions {
  /** Opens a new v2 socket (cookie or native bearer header, never a URL token). */
  open(): RealtimeSocket;
  /** Subscribe to every room the user is a member of (e.g. for incoming calls). */
  inbox?: boolean;
  timers?: Timers;
  random?: () => number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /**
   * Asks the server over plain HTTP whether it offers v2 at all, after a
   * socket failed before hello (browsers do not expose the upgrade status).
   * "unsupported" (HTTP 404) stops v2; anything else, including a rejected
   * promise, retries with backoff.
   */
  probe?: () => Promise<RealtimeProbeVerdict | string | undefined>;
  /** Upper bound of the first reconnect after a server drain (default 5 s). */
  drainSpreadMs?: number;
}

/** Close codes a server sends when it restarts or drains. */
const DRAIN_CLOSE_CODES = new Set([1001, 1012]);
/** Failures before any hello that count as "unsupported" when there is no probe. */
const UNPROBED_PREHELLO_LIMIT = 3;

/** Status code the server uses when the socket lost access (session, membership). */
export const REALTIME_POLICY_CLOSE = 1008;

/**
 * Exponential backoff with equal jitter: attempt n waits between d/2 and d,
 * where d = base·2^n capped at max, so reconnecting clients spread out
 * after a gateway restart instead of arriving together.
 */
export function reconnectDelay(attempt: number, random: () => number = Math.random, base = 1000, max = 30000): number {
  const cap = Math.min(max, base * 2 ** Math.max(0, Math.min(attempt, 30)));
  return Math.round(cap / 2 + random() * (cap / 2));
}

interface Room {
  listeners: Set<(hint: RealtimeHint) => void>;
  /** Last event sequence applied; sent as "after" to resume after a reconnect. */
  after?: number;
}

const defaultTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class RealtimeConnection {
  status: RealtimeStatus = "connecting";
  private socket?: RealtimeSocket;
  private helloSeen = false;
  private everOpen = false;
  private attempt = 0;
  private heartbeatMs = 25000;
  private retry?: unknown;
  private watchdog?: unknown;
  private closed = false;
  private preHelloFailures = 0;
  private readonly rooms = new Map<string, Room>();
  private readonly hintListeners = new Set<(hint: RealtimeHint) => void>();
  private readonly syncListeners = new Set<(sync: RealtimeSync) => void>();
  private lastSync?: RealtimeSync;
  private readonly statusListeners = new Set<(status: RealtimeStatus) => void>();
  private readonly timers: Timers;

  constructor(private readonly options: RealtimeOptions) {
    this.timers = options.timers ?? defaultTimers;
    this.connect();
  }

  /** Follow one room. The returned function stops following it. */
  subscribe(conversationId: string, listener: (hint: RealtimeHint) => void): () => void {
    let room = this.rooms.get(conversationId);
    if (!room) {
      room = { listeners: new Set() };
      this.rooms.set(conversationId, room);
      if (this.status === "open") this.send({ type: "subscribe", rooms: [{ id: conversationId }] });
    }
    room.listeners.add(listener);
    return () => {
      const current = this.rooms.get(conversationId);
      if (!current) return;
      current.listeners.delete(listener);
      if (current.listeners.size === 0) {
        this.rooms.delete(conversationId);
        if (this.status === "open") this.send({ type: "unsubscribe", rooms: [{ id: conversationId }] });
      }
    };
  }

  /** Every hint of every room, including inbox rooms (e.g. call invitations). */
  onHint(listener: (hint: RealtimeHint) => void): () => void {
    this.hintListeners.add(listener);
    return () => this.hintListeners.delete(listener);
  }

  /** Read-state and receipt changes of this user (T017.04). */
  onSync(listener: (sync: RealtimeSync) => void): () => void {
    this.syncListeners.add(listener);
    return () => this.syncListeners.delete(listener);
  }

  /** The latest sync revisions seen on this connection, if any. */
  get sync(): RealtimeSync | undefined {
    return this.lastSync;
  }

  onStatus(listener: (status: RealtimeStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /** True once close() was called; a reconnecting connection is not ended. */
  get ended(): boolean {
    return this.closed;
  }

  close(): void {
    this.closed = true;
    this.clear();
    const socket = this.socket;
    this.socket = undefined;
    socket?.close(1000, "Closed by client.");
    this.setStatus("closed");
  }

  private clear() {
    if (this.retry !== undefined) this.timers.clearTimeout(this.retry);
    if (this.watchdog !== undefined) this.timers.clearTimeout(this.watchdog);
    this.retry = this.watchdog = undefined;
  }

  private setStatus(status: RealtimeStatus) {
    if (this.status === status) return;
    this.status = status;
    for (const listener of [...this.statusListeners]) listener(status);
  }

  private send(frame: unknown) {
    try {
      this.socket?.send(JSON.stringify(frame));
    } catch {
      // The close handler reconnects.
    }
  }

  private connect() {
    if (this.closed) return;
    this.helloSeen = false;
    let socket: RealtimeSocket;
    try {
      socket = this.options.open();
    } catch {
      this.lost(undefined);
      return;
    }
    this.socket = socket;
    if (this.status !== "unavailable") this.setStatus("connecting");
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      this.frame(String(event.data));
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.lost(event?.code);
    };
    socket.onerror = () => {
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    };
  }

  private arm() {
    if (this.watchdog !== undefined) this.timers.clearTimeout(this.watchdog);
    const socket = this.socket;
    this.watchdog = this.timers.setTimeout(() => {
      // Half-open: nothing (not even a ping) for two heartbeats.
      if (this.socket === socket) socket?.close(4000, "Heartbeat missed.");
    }, this.heartbeatMs * 2 + 5000);
  }

  private frame(raw: string) {
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(raw);
    } catch {
      return;
    }
    if (frame.v !== REALTIME_PROTOCOL_VERSION) return;
    this.arm();
    const room = typeof frame.conversationId === "string" ? frame.conversationId : "";
    switch (frame.type) {
      case "hello": {
        this.helloSeen = this.everOpen = true;
        this.attempt = 0;
        this.preHelloFailures = 0;
        if (typeof frame.heartbeatMs === "number" && frame.heartbeatMs > 0) this.heartbeatMs = frame.heartbeatMs;
        this.arm();
        const rooms = [...this.rooms].map(([id, state]) => (state.after === undefined ? { id } : { id, after: state.after }));
        this.send({ type: "subscribe", inbox: !!this.options.inbox, rooms });
        this.setStatus("open");
        return;
      }
      case "ping":
        this.send({ type: "pong" });
        return;
      case "ready": {
        const state = this.rooms.get(room);
        const sequence = Number(frame.eventSequence);
        if (state && state.after === undefined && Number.isSafeInteger(sequence)) state.after = sequence;
        this.emit(room, { kind: "ready", conversationId: room, eventSequence: sequence, ...(frame.inbox ? { inbox: true } : {}) });
        return;
      }
      case "hint": {
        const sequence = Number(frame.eventSequence);
        if (!room || !Number.isSafeInteger(sequence)) return;
        const state = this.rooms.get(room);
        if (state) {
          if (state.after !== undefined && sequence <= state.after) return;
          state.after = sequence;
        }
        this.emit(room, {
          kind: "changed",
          conversationId: room,
          eventId: String(frame.eventId ?? ""),
          eventSequence: sequence,
          eventKind: String(frame.eventKind ?? ""),
        });
        return;
      }
      case "sync": {
        const readRevision = Number(frame.readRevision);
        const receiptRevision = Number(frame.receiptRevision);
        if (!Number.isSafeInteger(readRevision) || !Number.isSafeInteger(receiptRevision)) return;
        const sync = { readRevision, receiptRevision };
        this.lastSync = sync;
        for (const listener of [...this.syncListeners]) listener(sync);
        return;
      }
      case "refetch_required":
      case "revoked":
        // A revoked room is re-read over HTTP, which reports the lost access.
        if (room) this.refetch(room);
        else if (frame.type === "refetch_required") this.refetchAll();
        return;
    }
  }

  private emit(room: string, hint: RealtimeHint) {
    for (const listener of [...(this.rooms.get(room)?.listeners ?? [])]) listener(hint);
    for (const listener of [...this.hintListeners]) listener(hint);
  }

  private refetch(room: string) {
    const state = this.rooms.get(room);
    if (state) state.after = undefined;
    this.emit(room, { kind: "refetch_required", conversationId: room });
  }

  private refetchAll() {
    for (const room of [...this.rooms.keys()]) this.refetch(room);
    for (const listener of [...this.hintListeners]) listener({ kind: "refetch_required", conversationId: "" });
  }

  private lost(code: number | undefined) {
    if (this.watchdog !== undefined) this.timers.clearTimeout(this.watchdog);
    this.watchdog = undefined;
    if (this.closed) return;
    if (!this.everOpen) {
      // v2 never answered. Only a definitive signal falls back to v1.
      const attempt = this.attempt++;
      const probe = this.options.probe;
      if (!probe) {
        if (++this.preHelloFailures >= UNPROBED_PREHELLO_LIMIT) this.setStatus("unavailable");
        else this.schedule(reconnectDelay(attempt, this.options.random, this.options.baseDelayMs, this.options.maxDelayMs));
        return;
      }
      const retry = () => {
        if (!this.closed && !this.socket && this.retry === undefined)
          this.schedule(reconnectDelay(attempt, this.options.random, this.options.baseDelayMs, this.options.maxDelayMs));
      };
      probe().then((verdict) => {
        if (this.closed || this.socket) return;
        if (verdict === "unsupported") this.setStatus("unavailable");
        else retry();
      }, retry);
      return;
    }
    this.setStatus("closed");
    if (code === REALTIME_POLICY_CLOSE) this.refetchAll();
    if (code !== undefined && DRAIN_CLOSE_CODES.has(code)) {
      // The server is draining: everyone was just disconnected at once.
      // Spread the first reconnect instead of the 0.5–1 s of a reset backoff.
      const spread = this.options.drainSpreadMs ?? 5000;
      const random = this.options.random ?? Math.random;
      this.attempt = Math.max(this.attempt, 1);
      this.schedule(Math.round(500 + random() * Math.max(0, spread - 500)));
      return;
    }
    this.schedule(reconnectDelay(this.attempt++, this.options.random, this.options.baseDelayMs, this.options.maxDelayMs));
  }

  private schedule(delay: number) {
    this.retry = this.timers.setTimeout(() => {
      this.retry = undefined;
      this.connect();
    }, delay);
  }
}
