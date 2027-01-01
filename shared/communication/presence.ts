// Connect 2.0 T025: presence and typing, shared by web and mobile.
//
// Both are ephemeral: they ride the v2 socket only (never the event log,
// replay or the v1 stream), so a client on v1 simply shows neither. The server
// aggregates a user's devices and decides who may see what; this module keeps
// what one client received, expires it on its own clock, and decides when the
// local device reports activity or typing. Every constant here mirrors the
// gateway default (backend/platform/realtime_presence.go, realtime_typing.go).

/** Display statuses, in the server's precedence order (highest first). */
export const PRESENCE_STATUSES = ["in_call", "dnd", "online", "away", "offline"] as const;
export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];

/** What one device reports about itself. */
export type DeviceActivity = "active" | "idle" | "background";

export interface DevicePresence {
  activity: DeviceActivity;
  dnd?: boolean;
  inCall?: boolean;
}

/** An indicator lasts this long after the last start it received. */
export const TYPING_TTL_MS = 6000;
/** A typing client re-sends start at most this often. */
export const TYPING_REFRESH_MS = 3000;
/** Rooms with more active members than this get no typing (server cap). */
export const TYPING_MAX_ROOM_MEMBERS = 100;
/** A closed socket keeps its device state this long (no flapping on reconnect). */
export const PRESENCE_GRACE_MS = 30000;
/** A device on another replica expires without a refresh after this long. */
export const PRESENCE_DEVICE_TTL_MS = 60000;
/** A device without input for this long reports idle (shown as away). */
export const PRESENCE_IDLE_AFTER_MS = 5 * 60 * 1000;
/** The most people one socket may watch. */
export const PRESENCE_ROSTER_MAX = 200;
/** Roster changes within this window are sent as one presence_subscribe. */
export const PRESENCE_SUBSCRIBE_DEBOUNCE_MS = 300;
/**
 * A roster the server could not apply (presence_unavailable) or that may have
 * been throttled (rate_limited before its snapshot arrived) is sent again
 * after this delay, doubling, at most PRESENCE_ROSTER_RETRIES times until a
 * snapshot arrives. The server also applies the latest throttled roster on
 * its own (latest wins), so this is a bounded safety net.
 */
export const PRESENCE_ROSTER_RETRY_MS = 2000;
export const PRESENCE_ROSTER_RETRIES = 3;

/**
 * Folds a user's live devices into one status, exactly like the gateway:
 * offline without a device; in_call if any device is in a call; dnd if any is
 * in do-not-disturb; online if any is active; otherwise away.
 */
export function aggregatePresence(devices: readonly DevicePresence[]): PresenceStatus {
  if (devices.length === 0) return "offline";
  if (devices.some((d) => d.inCall)) return "in_call";
  if (devices.some((d) => d.dnd)) return "dnd";
  return devices.some((d) => d.activity === "active") ? "online" : "away";
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const defaultTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

// Every live store registers here so a scope reset (logout, company switch,
// hard denial) can erase what was received in the old scope (T018.02).
const liveStores = new Set<{ clear(): void }>();

/** Erases every received presence and typing state (scope reset). */
export function clearAllPresence(): void {
  for (const store of [...liveStores]) store.clear();
}

/** Number of live stores holding any received state (tests). */
export function presenceStoresHoldingData(): number {
  let n = 0;
  for (const store of liveStores) if ((store as unknown as { size: number }).size > 0) n++;
  return n;
}

export interface TypingFrame {
  conversationId: string;
  userId: string;
  state: "start" | "stop";
  ttlMs?: number;
}

/**
 * Typing indicators received for rooms. Each expires on this client's clock
 * TYPING_TTL_MS after its last start, whatever the server does, so a lost
 * stop never leaves an indicator behind.
 */
export class TypingIndicators {
  private readonly rooms = new Map<string, Map<string, { since: number; timer: unknown }>>();
  private readonly listeners = new Set<(room: string) => void>();
  private readonly timers: Timers;
  private readonly now: () => number;

  constructor(options: { timers?: Timers; now?: () => number } = {}) {
    this.timers = options.timers ?? defaultTimers;
    this.now = options.now ?? Date.now;
    liveStores.add(this);
  }

  /** Rooms with at least one typist. */
  get size(): number {
    return this.rooms.size;
  }

  apply(frame: TypingFrame): void {
    const { conversationId: room, userId: user } = frame;
    if (!room || !user) return;
    if (frame.state === "stop") {
      this.remove(room, user);
      return;
    }
    // Never trust a longer TTL than the contract's.
    const ttl = Math.min(Math.max(Number(frame.ttlMs) || TYPING_TTL_MS, 0), TYPING_TTL_MS);
    let typists = this.rooms.get(room);
    if (!typists) {
      typists = new Map();
      this.rooms.set(room, typists);
    }
    const existing = typists.get(user);
    if (existing) this.timers.clearTimeout(existing.timer);
    const timer = this.timers.setTimeout(() => this.remove(room, user), ttl);
    typists.set(user, { since: existing?.since ?? this.now(), timer });
    if (!existing) this.emit(room);
  }

  /** People typing in a room, longest first. */
  typists(room: string): string[] {
    const typists = this.rooms.get(room);
    if (!typists) return [];
    return [...typists].sort((a, b) => a[1].since - b[1].since).map(([user]) => user);
  }

  remove(room: string, user: string): void {
    const typists = this.rooms.get(room);
    const entry = typists?.get(user);
    if (!typists || !entry) return;
    this.timers.clearTimeout(entry.timer);
    typists.delete(user);
    if (typists.size === 0) this.rooms.delete(room);
    this.emit(room);
  }

  clearRoom(room: string): void {
    const typists = this.rooms.get(room);
    if (!typists) return;
    for (const entry of typists.values()) this.timers.clearTimeout(entry.timer);
    this.rooms.delete(room);
    this.emit(room);
  }

  clear(): void {
    for (const room of [...this.rooms.keys()]) this.clearRoom(room);
  }

  onChange(listener: (room: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.clear();
    this.listeners.clear();
    liveStores.delete(this);
  }

  private emit(room: string) {
    for (const listener of [...this.listeners]) listener(room);
  }
}

/**
 * The sending side of typing. Call input() on every change of the composer
 * text: the first change sends start, later ones re-send it at most every
 * TYPING_REFRESH_MS, an emptied composer (sent or cleared) sends stop.
 */
export class TypingEmitter {
  private readonly lastStart = new Map<string, number>();

  constructor(
    private readonly send: (room: string, state: "start" | "stop") => void,
    private readonly now: () => number = Date.now,
  ) {}

  input(room: string, text: string): void {
    if (!room) return;
    if (!text.trim()) {
      this.stop(room);
      return;
    }
    const last = this.lastStart.get(room);
    const now = this.now();
    if (last !== undefined && now - last < TYPING_REFRESH_MS) return;
    this.lastStart.set(room, now);
    this.send(room, "start");
  }

  /** Ends the indicator (message sent, composer cleared, room left). */
  stop(room: string): void {
    if (this.lastStart.get(room) === undefined) return;
    const since = this.now() - (this.lastStart.get(room) as number);
    this.lastStart.delete(room);
    // After the TTL the indicator has already expired everywhere.
    if (since < TYPING_TTL_MS) this.send(room, "stop");
  }

  stopAll(): void {
    for (const room of [...this.lastStart.keys()]) this.stop(room);
  }
}

/**
 * Follows a composer draft and turns its body changes into typing: a changed,
 * non-empty body is input; a body that becomes empty (sent or cleared) is a
 * stop. Leaving (the returned function) stops too.
 */
export function followDraftTyping(
  subscribe: (listener: () => void) => () => void,
  readBody: () => string,
  emitter: TypingEmitter,
  room: string,
): () => void {
  let last = readBody();
  const stop = subscribe(() => {
    const body = readBody();
    if (body === last) return;
    last = body;
    emitter.input(room, body);
  });
  return () => {
    stop();
    emitter.stop(room);
  };
}

/**
 * This device's activity: active on input, idle after PRESENCE_IDLE_AFTER_MS
 * without input, background while the app is backgrounded. report() is called
 * only on a change.
 */
export class ActivityMonitor {
  private current?: DeviceActivity;
  private idleTimer?: unknown;
  private hidden = false;

  constructor(
    private readonly report: (activity: DeviceActivity) => void,
    private readonly timers: Timers = defaultTimers,
    private readonly idleAfterMs = PRESENCE_IDLE_AFTER_MS,
  ) {
    this.input();
  }

  get activity(): DeviceActivity | undefined {
    return this.current;
  }

  input(): void {
    if (this.hidden) return;
    this.set("active");
    if (this.idleTimer !== undefined) this.timers.clearTimeout(this.idleTimer);
    this.idleTimer = this.timers.setTimeout(() => {
      this.idleTimer = undefined;
      this.set("idle");
    }, this.idleAfterMs);
  }

  background(): void {
    this.hidden = true;
    if (this.idleTimer !== undefined) this.timers.clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    this.set("background");
  }

  foreground(): void {
    this.hidden = false;
    this.input();
  }

  dispose(): void {
    if (this.idleTimer !== undefined) this.timers.clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
  }

  private set(activity: DeviceActivity) {
    if (this.current === activity) return;
    this.current = activity;
    this.report(activity);
  }
}

export interface PresenceEntry {
  status: PresenceStatus;
  /** When the person was last here. Left out while they are here, and when the viewer may not see them. */
  lastSeenAt?: string;
}

export interface PresenceFrame {
  users?: unknown;
  snapshot?: unknown;
}

/**
 * The people this client watches and what it last heard about them. watch()
 * is reference-counted per screen; users() is the roster to send.
 */
export class PresenceRoster {
  private readonly watched = new Map<string, number>();
  private readonly entries = new Map<string, PresenceEntry>();
  private readonly listeners = new Set<(users: string[]) => void>();
  private readonly rosterListeners = new Set<() => void>();

  constructor() {
    liveStores.add(this);
  }

  /** Number of people with a received status. */
  get size(): number {
    return this.entries.size;
  }

  watch(users: readonly string[]): () => void {
    const unique = [...new Set(users.filter(Boolean))];
    let changed = false;
    for (const user of unique) {
      const n = this.watched.get(user) ?? 0;
      this.watched.set(user, n + 1);
      if (n === 0) changed = true;
    }
    if (changed) this.rosterChanged();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      let removed = false;
      for (const user of unique) {
        const n = (this.watched.get(user) ?? 1) - 1;
        if (n > 0) this.watched.set(user, n);
        else {
          this.watched.delete(user);
          this.entries.delete(user);
          removed = true;
        }
      }
      if (removed) this.rosterChanged();
    };
  }

  /** The roster to send, bounded by PRESENCE_ROSTER_MAX. */
  users(): string[] {
    return [...this.watched.keys()].sort().slice(0, PRESENCE_ROSTER_MAX);
  }

  get(user: string): PresenceEntry | undefined {
    return this.entries.get(user);
  }

  /** Applies a server presence frame; returns the people whose entry changed. */
  apply(frame: PresenceFrame): string[] {
    const list = Array.isArray(frame.users) ? frame.users : [];
    const changed = new Set<string>();
    const named = new Set<string>();
    for (const raw of list) {
      const item = raw as { userId?: unknown; status?: unknown; lastSeenAt?: unknown };
      const user = typeof item.userId === "string" ? item.userId : "";
      if (!user) continue;
      named.add(user);
      const status = item.status;
      if (typeof status !== "string" || !(PRESENCE_STATUSES as readonly string[]).includes(status) || !this.watched.has(user)) {
        // "unknown" (no longer visible) or a status this build does not know.
        if (this.entries.delete(user)) changed.add(user);
        continue;
      }
      const entry: PresenceEntry = { status: status as PresenceStatus };
      if (typeof item.lastSeenAt === "string" && status !== "online" && status !== "in_call") entry.lastSeenAt = item.lastSeenAt;
      const old = this.entries.get(user);
      if (old?.status !== entry.status || old?.lastSeenAt !== entry.lastSeenAt) {
        this.entries.set(user, entry);
        changed.add(user);
      }
    }
    if (frame.snapshot === true) {
      // A roster answer names everyone visible; the rest are not.
      for (const user of [...this.entries.keys()]) {
        if (!named.has(user)) {
          this.entries.delete(user);
          changed.add(user);
        }
      }
    }
    const out = [...changed];
    if (out.length) for (const listener of [...this.listeners]) listener(out);
    return out;
  }

  onChange(listener: (users: string[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Called when the roster to send changed (the connection debounces it). */
  onRosterChange(listener: () => void): () => void {
    this.rosterListeners.add(listener);
    return () => this.rosterListeners.delete(listener);
  }

  /**
   * Forgets what was received; the watched roster stays with its screens.
   * Also used when the socket closes or falls back to v1: a status that can
   * no longer be updated is not shown as current.
   */
  clear(): void {
    const users = [...this.entries.keys()];
    this.entries.clear();
    if (users.length) for (const listener of [...this.listeners]) listener(users);
  }

  dispose(): void {
    this.clear();
    this.listeners.clear();
    this.rosterListeners.clear();
    liveStores.delete(this);
  }

  private rosterChanged() {
    for (const listener of [...this.rosterListeners]) listener();
  }
}

/** A short label for a status, e.g. for a presence dot's accessible name. */
export function presenceLabel(entry: PresenceEntry | undefined): string {
  if (entry?.lastSeenAt) return `Last seen ${formatLastSeen(entry.lastSeenAt)}`;
  switch (entry?.status) {
    case "online":
      return "Online";
    case "away":
      return "Away";
    case "dnd":
      return "Do not disturb";
    case "in_call":
      return "In a call";
    case "offline":
      return "Offline";
  }
  return "";
}

function formatLastSeen(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "recently";
  return at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** "Alex is typing", "Alex and Sam are typing", "Several people are typing". */
export function typingLabel(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return "Several people are typing…";
}
