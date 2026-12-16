// T042: breakout rooms, shared by web and mobile.
//
// The server is the authority on where a person is: the main room or one
// breakout room. A client follows: it reads its place, asks for a grant for
// that place and connects to it. A grant for any other place is refused, so
// joinCallPlace simply asks again when the place changed under it.
//
// A main-room join says "breakouts: true" only for a meeting's call on a
// server that has breakout rooms. Apps that never say it stay in the main
// room.

export type BreakoutState = "none" | "planned" | "open" | "closed";

export interface BreakoutPerson {
  kind: "member" | "guest";
  id: string;
  name: string;
  role: string;
  /** Planned room, or the room they are in when inRoom. */
  roomId: string;
  inRoom: boolean;
  generation: number;
  inCall: boolean;
  /** Their app can join breakout rooms. */
  supported: boolean;
}

export interface BreakoutRoomInfo {
  id: string;
  name: string;
}

export interface BreakoutAnnouncement {
  id: string;
  text: string;
  authorName: string;
  createdAt: string;
}

export interface BreakoutPlace {
  place: "main" | "room";
  roomId: string;
  roomName: string;
  generation: number;
}

export interface BreakoutView {
  meetingId: string;
  occurrenceId: string;
  callId: string;
  state: BreakoutState;
  generation: number;
  version: number;
  closesAt: string | null;
  serverTime: string;
  closeReason: string;
  canManage: boolean;
  me: BreakoutPlace & { canReturn: boolean };
  rooms: BreakoutRoomInfo[];
  people: BreakoutPerson[];
  announcements: BreakoutAnnouncement[];
}

/** An admitted guest's own place, in its session poll. */
export interface GuestBreakout extends BreakoutPlace {
  open: boolean;
  closesAt: string | null;
  serverTime: string;
  announcements: BreakoutAnnouncement[];
}

export const MAX_BREAKOUT_ROOMS = 20;
export const MAX_BREAKOUT_ROOM_NAME = 60;
export const MAX_BREAKOUT_ANNOUNCEMENT = 500;
export const BREAKOUT_POLL_MS = 5000;
/** Countdown choices for closing, in seconds (0: now). */
export const BREAKOUT_COUNTDOWNS: readonly number[] = [0, 60, 120, 300];

const enc = encodeURIComponent;
/** Paths relative to /companies/{company}, except the guest one. */
export const breakoutPaths = {
  base: (meeting: string, occurrence: string) => `/meetings/${enc(meeting)}/occurrences/${enc(occurrence)}/breakouts`,
  forCall: (call: string) => `/calls/${enc(call)}/breakouts`,
  guestToken: "/meeting-guest/breakouts/token",
};

// --- Parsing (defensive: malformed rows are dropped) -------------------------

const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const int = (v: unknown) => (Number.isSafeInteger(v) ? (v as number) : 0);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const STATES: readonly string[] = ["none", "planned", "open", "closed"];

function parsePlace(raw: unknown): BreakoutPlace {
  const v = obj(raw);
  const room = v.place === "room" && !!str(v.roomId);
  return { place: room ? "room" : "main", roomId: room ? str(v.roomId) : "", roomName: room ? str(v.roomName) : "", generation: int(v.generation) };
}

function parseAnnouncements(raw: unknown): BreakoutAnnouncement[] {
  return list(raw)
    .map(obj)
    .filter((a) => str(a.id) && str(a.text))
    .map((a) => ({ id: str(a.id), text: str(a.text), authorName: str(a.authorName), createdAt: str(a.createdAt) }));
}

/** Reads GET …/breakouts, or the `breakouts` of an action's answer. */
export function parseBreakouts(raw: unknown): BreakoutView | null {
  let v = obj(raw);
  if (v.breakouts && typeof v.breakouts === "object") v = obj(v.breakouts);
  if (!str(v.meetingId) || !str(v.occurrenceId) || !STATES.includes(str(v.state))) return null;
  return {
    meetingId: str(v.meetingId),
    occurrenceId: str(v.occurrenceId),
    callId: str(v.callId),
    state: v.state as BreakoutState,
    generation: int(v.generation),
    version: int(v.version),
    closesAt: str(v.closesAt) || null,
    serverTime: str(v.serverTime),
    closeReason: str(v.closeReason),
    canManage: v.canManage === true,
    me: { ...parsePlace(v.me), canReturn: obj(v.me).canReturn === true },
    rooms: list(v.rooms)
      .map(obj)
      .filter((r) => str(r.id))
      .map((r) => ({ id: str(r.id), name: str(r.name) || "Room" })),
    people: list(v.people)
      .map(obj)
      .filter((p) => str(p.id) && (p.kind === "member" || p.kind === "guest"))
      .map((p) => ({
        kind: p.kind as "member" | "guest",
        id: str(p.id),
        name: str(p.name) || (p.kind === "guest" ? "Guest" : "Member"),
        role: str(p.role),
        roomId: str(p.roomId),
        inRoom: p.inRoom === true,
        generation: int(p.generation),
        inCall: p.inCall === true,
        supported: p.supported !== false,
      })),
    announcements: parseAnnouncements(v.announcements),
  };
}

export function parseGuestBreakout(raw: unknown): GuestBreakout | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const v = obj(raw);
  return { ...parsePlace(v), open: v.open === true, closesAt: str(v.closesAt) || null, serverTime: str(v.serverTime), announcements: parseAnnouncements(v.announcements) };
}

// --- Requests ------------------------------------------------------------------

/** An even split of people over new rooms: members first, so a room with a guest has a member. */
export function splitIntoRooms(people: readonly BreakoutPerson[], count: number, existing: readonly BreakoutRoomInfo[] = []) {
  const rooms = Array.from({ length: count }, (_, i) => ({
    ...(existing[i] ? { id: existing[i].id } : {}),
    name: existing[i]?.name ?? `Room ${i + 1}`,
    people: [] as { kind: "member" | "guest"; id: string }[],
  }));
  // Hosts and co-hosts stay in the main room unless they are put somewhere.
  const placed = people.filter((p) => p.supported && p.role !== "host" && p.role !== "cohost");
  const members = placed.filter((p) => p.kind === "member");
  const guests = placed.filter((p) => p.kind === "guest");
  members.forEach((p, i) => rooms[i % count].people.push({ kind: p.kind, id: p.id }));
  const withMember = rooms.filter((r) => r.people.length > 0);
  if (withMember.length) guests.forEach((p, i) => withMember[(members.length + i) % withMember.length].people.push({ kind: p.kind, id: p.id }));
  return rooms;
}

/** The plan request that keeps the view's plan, with these rooms. */
export function planRequest(view: BreakoutView, rooms: { id?: string; name: string; people: { kind: string; id: string }[] }[]) {
  return { expectedVersion: view.version, rooms };
}

/** Seconds left on the server's clock, or null without a countdown. */
export function secondsLeft(view: Pick<BreakoutView, "closesAt" | "serverTime">, sinceReadMs: number): number | null {
  if (!view.closesAt) return null;
  const left = Date.parse(view.closesAt) - Date.parse(view.serverTime) - Math.max(0, sinceReadMs);
  return Number.isFinite(left) ? Math.max(0, Math.ceil(left / 1000)) : null;
}

export function countdownText(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `Rooms close in ${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

/** The place changed: the current connection is for another one. */
export function placeChanged(connected: BreakoutPlace | undefined, wanted: BreakoutPlace): boolean {
  const at = connected?.place === "room" ? connected : undefined;
  if (wanted.place === "main") return !!at;
  return !at || at.roomId !== wanted.roomId || at.generation !== wanted.generation;
}

export function isBreakoutNotice(action: string): boolean {
  return action.startsWith("breakout_");
}

export function breakoutNoticeText(action: string): string {
  switch (action) {
    case "breakout_opened":
      return "Breakout rooms are open.";
    case "breakout_moved":
      return "A host moved you.";
    case "breakout_announcement":
      return "The host sent an announcement.";
    case "breakout_countdown":
      return "The host changed when the rooms close.";
    case "breakout_closed":
      return "The breakout rooms closed. You are back in the main room.";
    default:
      return "The breakout rooms changed.";
  }
}

export function breakoutErrorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case "moderator_only":
      return "Only the host or a co-host can do this.";
    case "target_is_host":
      return "Nobody can move the host.";
    case "breakouts_open":
      return "The rooms are already open. Move people instead.";
    case "breakouts_closed":
      return "The breakout rooms are closed.";
    case "breakout_stale":
    case "version_conflict":
      return "The breakout rooms changed meanwhile. Check them and try again.";
    case "breakout_unsupported":
      return "This person's app cannot join breakout rooms. They stay in the main room.";
    case "breakout_guest_alone":
      return "Put at least one member in every room that has a guest.";
    case "breakout_not_assigned":
      return "You are not assigned to this breakout room.";
    case "breakout_room_not_found":
      return "This breakout room does not exist any more.";
    case "participant_not_found":
      return "This person is not in the meeting.";
    case "meeting_not_started":
      return "Start the meeting's call first.";
    case "meeting_host_absent":
      return "Nobody from the meeting is in this room yet. Wait a moment and try again.";
    case "breakout_announcement_limit":
      return "This is too many announcements for one opening.";
    default:
      return fallback;
  }
}

// --- Joining the place the server says ------------------------------------------

/** What joinCallPlace needs from a platform's own request functions. */
export interface PlaceRequests<C> {
  /** The current place; null when the call has no breakout rooms at all. */
  place(): Promise<BreakoutPlace | null>;
  /** A main-room grant. follows: say that this app can follow a move. */
  main(follows: boolean): Promise<C>;
  /** A grant for the breakout room. */
  room(place: BreakoutPlace): Promise<C>;
  /** Stops a join nobody waits for any more. */
  current?(): boolean;
  wait?(ms: number): Promise<void>;
}

// The place changed between reading it and asking for the grant.
const PLACE_CHANGED = ["breakout_assigned", "breakout_not_assigned", "breakout_stale", "breakouts_closed"];
export const BREAKOUT_MOVING_RETRY_MS = 1000;
const MAX_ATTEMPTS = 30;

const codeOf = (e: unknown) => (e && typeof e === "object" ? str((e as { code?: unknown }).code) : "");

/**
 * Connects to wherever the server has the person: reads the place, asks for
 * its grant, and starts over when the place changed or waits a second while
 * the provider still has them in the room they come from.
 */
export async function joinCallPlace<C>(requests: PlaceRequests<C>): Promise<{ connection: C; place: BreakoutPlace | null }> {
  const wait = requests.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  for (let attempt = 1; ; attempt++) {
    const place = await requests.place();
    try {
      const connection = place?.place === "room" ? await requests.room(place) : await requests.main(!!place);
      return { connection, place };
    } catch (e) {
      const code = codeOf(e);
      const moving = code === "breakout_moving";
      if ((!moving && !PLACE_CHANGED.includes(code)) || attempt >= MAX_ATTEMPTS || requests.current?.() === false) throw e;
      // A changed place is read again at once, the first time.
      if (moving || attempt > 1) await wait(BREAKOUT_MOVING_RETRY_MS);
    }
  }
}

/** The place of a member in a call; null for a call without breakout rooms. */
export async function readCallPlace(read: () => Promise<unknown>): Promise<{ view: BreakoutView | null; place: BreakoutPlace | null }> {
  let raw: unknown;
  try {
    raw = await read();
  } catch (e) {
    // Not a meeting's call, or a server without breakout rooms.
    if (e && typeof e === "object" && (e as { status?: unknown }).status === 404) return { view: null, place: null };
    throw e;
  }
  const view = parseBreakouts(raw);
  return { view, place: view ? view.me : null };
}
