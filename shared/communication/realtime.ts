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
// jitter, and resume from the last applied sequence per room. If the very
// first attempt fails before the server's hello (404 when v2 is disabled, an
// upgrade failure or an older server), the status becomes "unavailable" and
// callers fall back to the v1 stream.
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

export type RealtimeStatus = "connecting" | "open" | "closed" | "unavailable";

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
}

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
  private readonly rooms = new Map<string, Room>();
  private readonly hintListeners = new Set<(hint: RealtimeHint) => void>();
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

  onStatus(listener: (status: RealtimeStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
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
      // v2 never answered: the server does not offer it here. Use v1.
      this.setStatus("unavailable");
      return;
    }
    this.setStatus("closed");
    if (code === REALTIME_POLICY_CLOSE) this.refetchAll();
    const delay = reconnectDelay(this.attempt++, this.options.random, this.options.baseDelayMs, this.options.maxDelayMs);
    this.retry = this.timers.setTimeout(() => {
      this.retry = undefined;
      this.connect();
    }, delay);
  }
}
