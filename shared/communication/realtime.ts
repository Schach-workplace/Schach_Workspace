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
// this also holds for a reconnect after v2 was open, because the server can
// withdraw v2 at any time (T056: kill switch or smaller release cohort);
// without a probe, three consecutive failures before any hello count as
// definitive.
//
// T025: presence and typing ride the same socket as ephemeral frames. The
// connection keeps the received state (TypingIndicators, PresenceRoster), re-
// sends this device's activity and the watched roster after every hello, and
// drops typing and presence when the socket closes or falls back to v1 (no
// update can arrive then, so nothing stale is shown as current). A roster the
// server reports it could not apply (presence_unavailable, or rate_limited
// before its snapshot) is sent again with a bounded backoff. On v1 there is
// neither, and nothing is sent.
import { REALTIME_PROTOCOL_VERSION } from "./events";
import { parseMeetingLiveFrame, type MeetingLiveFrame } from "./meetingLive";
import {
  PRESENCE_ROSTER_RETRIES,
  PRESENCE_ROSTER_RETRY_MS,
  PRESENCE_SUBSCRIBE_DEBOUNCE_MS,
  PresenceRoster,
  TypingIndicators,
  type DevicePresence,
} from "./presence";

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

/**
 * T033: one of this user's calls moved to another of their devices
 * (deviceId now holds it under deviceEpoch). Sent only to the user's own
 * sockets; a device that held the call under a lower epoch ends it quietly.
 */
export interface RealtimeCallMoved {
  callId: string;
  deviceId: string;
  deviceEpoch: number;
}

/** T039: a meeting moderation action that affects this user. */
export interface RealtimeModeration {
  revision: number;
  action: string;
  meetingId: string;
  occurrenceId: string;
  callId: string;
}

/** T045: a live caption of a call was stored; read it over HTTP. */
export interface RealtimeCaption {
  conversationId: string;
  callId: string;
  sequence: number;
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
  /** Optional discovery before the first upgrade. The stream still enforces access. */
  available?: () => Promise<boolean>;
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
  /** Clock for typing expiry (tests); defaults to Date.now. */
  now?: () => number;
}

/** Close codes a server sends when it restarts or drains. */
const DRAIN_CLOSE_CODES = new Set([1001, 1012]);
/** Failures before any hello that count as "unsupported" when there is no probe. */
const UNPROBED_PREHELLO_LIMIT = 3;
/** How long a probe may take before it counts as a transient failure. */
const PROBE_TIMEOUT_MS = 10000;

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
  private cancelProbe?: () => void;
  private readonly rooms = new Map<string, Room>();
  private readonly hintListeners = new Set<(hint: RealtimeHint) => void>();
  private readonly syncListeners = new Set<(sync: RealtimeSync) => void>();
  private readonly meetingLiveListeners = new Set<(frame: MeetingLiveFrame) => void>();
  private readonly callMovedListeners = new Set<(moved: RealtimeCallMoved) => void>();
  private readonly moderationListeners = new Set<(moderation: RealtimeModeration) => void>();
  private lastSync?: RealtimeSync;
  private readonly captionListeners = new Set<(caption: RealtimeCaption) => void>();
  private readonly statusListeners = new Set<(status: RealtimeStatus) => void>();
  private readonly timers: Timers;
  /** T025: who is typing where, as received on this socket. */
  readonly typing: TypingIndicators;
  /** T025: the people watched through this socket and their last status. */
  readonly presence: PresenceRoster;
  private device?: DevicePresence;
  // T026: the user's do-not-disturb, held apart from the activity the
  // device reports, so an activity change never drops it.
  private dnd = false;
  private rosterTimer?: unknown;
  /** A roster was sent and its snapshot has not arrived yet. */
  private rosterAwaiting = false;
  private rosterRetries = 0;
  private rosterRetry?: unknown;
  private readonly stopRoster: () => void;

  constructor(private readonly options: RealtimeOptions) {
    this.timers = options.timers ?? defaultTimers;
    this.typing = new TypingIndicators({ timers: this.timers, now: options.now });
    this.presence = new PresenceRoster();
    this.stopRoster = this.presence.onRosterChange(() => this.scheduleRoster());
    if (options.available) {
      options.available().then(
        (enabled) => {
          if (this.closed) return;
          if (enabled) this.connect();
          else this.setStatus("unavailable");
        },
        () => this.connect(),
      );
    } else {
      this.connect();
    }
  }

  /** Reports this device's activity (sent now if open, and after every reconnect). */
  setPresence(device: DevicePresence): void {
    const same =
      this.device &&
      this.device.activity === device.activity &&
      !!this.device.dnd === !!device.dnd &&
      !!this.device.inCall === !!device.inCall;
    this.device = { ...device };
    if (!same && this.status === "open") this.sendPresence();
  }

  /**
   * T026: projects the user's do-not-disturb setting (stored on the server
   * with the notification settings) into this device's presence, so peers
   * see the dnd status. There is no second DND state.
   */
  setDnd(dnd: boolean): void {
    if (this.dnd === dnd) return;
    this.dnd = dnd;
    if (this.device && this.status === "open") this.sendPresence();
  }

  /** Watch people's presence; the returned function stops watching them. */
  watchPresence(users: readonly string[]): () => void {
    return this.presence.watch(users);
  }

  /** Sends a typing change for a room (only while the v2 socket is open). */
  sendTyping(conversationId: string, state: "start" | "stop"): void {
    if (this.status === "open" && conversationId) this.send({ type: "typing", conversationId, state });
  }

  private sendPresence() {
    const device = this.device;
    if (!device) return;
    this.send({ type: "presence", activity: device.activity, dnd: !!device.dnd || this.dnd, inCall: !!device.inCall });
  }

  private scheduleRoster() {
    if (this.rosterTimer !== undefined || this.closed) return;
    this.rosterTimer = this.timers.setTimeout(() => {
      this.rosterTimer = undefined;
      if (this.status === "open") {
        this.rosterRetries = 0;
        this.sendRoster();
      }
    }, PRESENCE_SUBSCRIBE_DEBOUNCE_MS);
  }

  private sendRoster() {
    this.rosterAwaiting = true;
    this.send({ type: "presence_subscribe", users: this.presence.users() });
  }

  /** The roster may not have been applied: send it again, bounded. */
  private retryRoster() {
    if (!this.rosterAwaiting || this.rosterRetry !== undefined || this.rosterRetries >= PRESENCE_ROSTER_RETRIES) return;
    const delay = PRESENCE_ROSTER_RETRY_MS * 2 ** this.rosterRetries++;
    this.rosterRetry = this.timers.setTimeout(() => {
      this.rosterRetry = undefined;
      if (this.status === "open" && this.rosterAwaiting) this.sendRoster();
    }, delay);
  }

  private stopRosterRetry() {
    if (this.rosterRetry !== undefined) this.timers.clearTimeout(this.rosterRetry);
    this.rosterRetry = undefined;
    this.rosterAwaiting = false;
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

  /**
   * T040: meeting live changes (chat, hands, polls: re-read the live view)
   * and reactions (carried in the frame, never stored).
   */
  onMeetingLive(listener: (frame: MeetingLiveFrame) => void): () => void {
    this.meetingLiveListeners.add(listener);
    return () => this.meetingLiveListeners.delete(listener);
  }

  /** Read-state and receipt changes of this user (T017.04). */
  onSync(listener: (sync: RealtimeSync) => void): () => void {
    this.syncListeners.add(listener);
    return () => this.syncListeners.delete(listener);
  }

  /** T033: this user's call moved to another of their devices. */
  onCallMoved(listener: (moved: RealtimeCallMoved) => void): () => void {
    this.callMovedListeners.add(listener);
    return () => this.callMovedListeners.delete(listener);
  }

  /** Meeting moderation actions that affect this user (T039). */
  onModeration(listener: (moderation: RealtimeModeration) => void): () => void {
    this.moderationListeners.add(listener);
    return () => this.moderationListeners.delete(listener);
  }

  /** The latest sync revisions seen on this connection, if any. */
  get sync(): RealtimeSync | undefined {
    return this.lastSync;
  }

  /** Live caption hints of the calls this person is connected to (T045). */
  onCaption(listener: (caption: RealtimeCaption) => void): () => void {
    this.captionListeners.add(listener);
    return () => this.captionListeners.delete(listener);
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
    if (this.rosterTimer !== undefined) this.timers.clearTimeout(this.rosterTimer);
    this.rosterTimer = undefined;
    this.stopRosterRetry();
    this.stopRoster();
    this.typing.dispose();
    this.presence.dispose();
    const socket = this.socket;
    this.socket = undefined;
    socket?.close(1000, "Closed by client.");
    this.setStatus("closed");
  }

  private clear() {
    this.cancelProbe?.();
    this.cancelProbe = undefined;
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
        this.sendPresence();
        // The roster goes now; a debounced send still pending is redundant.
        if (this.rosterTimer !== undefined) this.timers.clearTimeout(this.rosterTimer);
        this.rosterTimer = undefined;
        this.rosterRetries = 0;
        if (this.presence.users().length) this.sendRoster();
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
      case "call_moved": {
        const callId = typeof frame.callId === "string" ? frame.callId : "";
        const deviceId = typeof frame.deviceId === "string" ? frame.deviceId : "";
        const deviceEpoch = Number(frame.deviceEpoch);
        if (!callId || !deviceId || !Number.isSafeInteger(deviceEpoch) || deviceEpoch <= 0) return;
        const moved = { callId, deviceId, deviceEpoch };
        for (const listener of [...this.callMovedListeners]) listener(moved);
        return;
      }
      case "moderation": {
        const revision = Number(frame.revision);
        const str = (v: unknown) => (typeof v === "string" ? v : "");
        if (!Number.isSafeInteger(revision) || !str(frame.action) || !str(frame.meetingId) || !str(frame.occurrenceId)) return;
        const moderation = { revision, action: str(frame.action), meetingId: str(frame.meetingId), occurrenceId: str(frame.occurrenceId), callId: str(frame.callId) };
        for (const listener of [...this.moderationListeners]) listener(moderation);
        return;
      }
      case "presence":
        if (frame.snapshot === true) {
          // The roster was applied.
          this.stopRosterRetry();
          this.rosterRetries = 0;
        }
        this.presence.apply(frame);
        return;
      case "error":
        if (frame.code === "presence_unavailable" || frame.code === "rate_limited") this.retryRoster();
        return;
      case "typing": {
        const userId = typeof frame.userId === "string" ? frame.userId : "";
        if (!room || !userId || (frame.state !== "start" && frame.state !== "stop")) return;
        this.typing.apply({ conversationId: room, userId, state: frame.state, ttlMs: Number(frame.ttlMs) || undefined });
        return;
      }
      case "meeting_live": {
        const parsed = parseMeetingLiveFrame(frame);
        if (parsed) for (const listener of [...this.meetingLiveListeners]) listener(parsed);
        return;
      }
      case "captions": {
        const callId = typeof frame.callId === "string" ? frame.callId : "";
        const sequence = Number(frame.sequence);
        if (!room || !callId || !Number.isSafeInteger(sequence)) return;
        for (const listener of [...this.captionListeners]) listener({ conversationId: room, callId, sequence });
        return;
      }
      case "refetch_required":
      case "revoked":
        // Typing in a room this socket lost is no longer current.
        if (frame.type === "revoked") {
          if (room) this.typing.clearRoom(room);
          else this.typing.clear();
        }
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
    // No stop and no presence change can arrive on a closed socket (or on
    // v1 after a fallback): indicators end here and statuses are forgotten
    // until the next hello re-sends the roster.
    this.typing.clear();
    this.presence.clear();
    this.stopRosterRetry();
    if (this.closed) return;
    const probe = this.options.probe;
    if (!this.helloSeen && (probe || !this.everOpen)) {
      // This attempt got no hello. Only a definitive signal falls back to v1.
      // It is asked after every such failure, also on a connection that was
      // open before: the server can withdraw v2 at any time (T056: the kill
      // switch or a smaller cohort closes the socket, and every reconnect is
      // then refused). The reconnect that failed was itself jittered, so the
      // probes of many clients are spread as well.
      if (this.everOpen) this.setStatus("closed");
      const attempt = this.attempt++;
      if (!probe) {
        if (++this.preHelloFailures >= UNPROBED_PREHELLO_LIMIT) this.setStatus("unavailable");
        else this.schedule(reconnectDelay(attempt, this.options.random, this.options.baseDelayMs, this.options.maxDelayMs));
        return;
      }
      const retry = () => {
        if (!this.closed && !this.socket && this.retry === undefined)
          this.schedule(reconnectDelay(attempt, this.options.random, this.options.baseDelayMs, this.options.maxDelayMs));
      };
      let settled = false;
      const settle = (verdict?: string) => {
        if (settled) return;
        settled = true;
        this.timers.clearTimeout(timeout);
        if (this.closed || this.socket) return;
        if (verdict === "unsupported") this.setStatus("unavailable");
        else retry();
      };
      // A probe that never answers must not end the reconnects.
      const timeout = this.timers.setTimeout(() => settle(), PROBE_TIMEOUT_MS);
      this.cancelProbe = () => settle();
      probe().then(settle, () => settle());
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
