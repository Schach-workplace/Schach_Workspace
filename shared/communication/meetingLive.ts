// T040: meeting chat, hand raise, reactions and polls, shared by web and
// mobile (members) and the web guest page.
//
// The server is the authority. Everything is scoped to ONE meeting
// occurrence and re-checked on every request:
//   - admitted attendees (members of the meeting's room who may join its
//     calls, and admitted guests) chat, raise or lower their hand, react and
//     vote while the occurrence is live (15 minutes before the start until 15
//     minutes after the end);
//   - afterwards guests have no access; room members still read the chat as
//     the room's history policy allows, and the polls whose fixed audience
//     they were in;
//   - the hand queue is ordered by the server's raise time; a host lowers
//     anyone's hand or all of them;
//   - reactions are never stored: a fixed allowlist, sent at most
//     MEETING_REACTION_LIMIT per MEETING_REACTION_WINDOW_MS per person
//     (the server answers 429 beyond it; ReactionThrottle keeps the client
//     under it), shown for a few seconds.
//
// Members get "meeting_live" realtime frames; clients also poll the live
// view with chat and reaction cursors, which is how guests (no socket) stay
// current. meetingLivePollDelay is the one polling rule: the server's
// pollAfterMs (2 s live, 15 s before the meeting, 0 = stop after it), slower
// while a live socket is connected, never in the background and never again
// after the server answered 401 or 404.
//
// A host may remove a chat line; clients drop the seqs the view lists in
// "removed". Nobody edits or deletes their own lines.

import { isForever } from "./policy";

export type MeetingLiveState = "upcoming" | "live" | "ended" | "cancelled";
export type MeetingParticipantKind = "member" | "guest";

/** The fixed reaction allowlist (Go mirror: meetingReactionEmoji). */
export const MEETING_REACTIONS = [
  { emoji: "👍", name: "Thumbs up" },
  { emoji: "👏", name: "Applause" },
  { emoji: "❤️", name: "Heart" },
  { emoji: "😂", name: "Laughing" },
  { emoji: "😮", name: "Surprised" },
  { emoji: "🎉", name: "Celebrate" },
] as const;

export const MEETING_REACTION_LIMIT = 10;
export const MEETING_REACTION_WINDOW_MS = 10_000;
/** How long a received reaction stays on screen. */
export const MEETING_REACTION_SHOW_MS = 4_000;
export const MEETING_CHAT_MAX = 2000;
export const MEETING_POLL_QUESTION_MAX = 240;
export const MEETING_POLL_OPTION_MAX = 120;
export const MEETING_LIVE_POLL_MS = 2000;
/** Polling while a live socket is connected (frames trigger re-reads). */
export const MEETING_SOCKET_POLL_MS = 15_000;

export interface MeetingChatLine {
  id: string;
  seq: number;
  authorKind: MeetingParticipantKind;
  authorId?: string;
  authorName: string;
  guest: boolean;
  mine: boolean;
  clientMessageId?: string;
  body: string;
  createdAt: string;
}

export interface MeetingHand {
  position: number;
  participantKey?: string;
  kind: MeetingParticipantKind;
  userId?: string;
  name: string;
  guest: boolean;
  mine: boolean;
  raisedAt: string;
}

export interface MeetingPoll {
  id: string;
  question: string;
  options: string[];
  state: "open" | "closed";
  counts: number[];
  votes: number;
  audience: number;
  /** -1 when the viewer has not voted. */
  myChoice: number;
  version: number;
  createdAt: string;
  closedAt?: string;
}

export interface MeetingReaction {
  seq: number;
  emoji: string;
  kind: MeetingParticipantKind;
  userId?: string;
  name: string;
  guest: boolean;
  mine: boolean;
  at: string;
}

export interface MeetingLiveView {
  occurrenceId: string;
  state: MeetingLiveState;
  live: boolean;
  admitted: boolean;
  canHost: boolean;
  me: { kind: MeetingParticipantKind; key: string };
  chat: MeetingChatLine[];
  chatCursor: number;
  chatMore: boolean;
  hands: MeetingHand[];
  polls: MeetingPoll[];
  reactions: MeetingReaction[];
  reactionCursor: number;
  reactionEmoji: string[];
  retentionDays: number;
  /** 0: do not poll (the meeting is over). */
  pollAfterMs: number;
  /** Seqs of lines a host removed or retention purged (drop them). */
  removed: number[];
}

/** A realtime "meeting_live" frame (members only). */
export interface MeetingLiveFrame {
  conversationId: string;
  occurrenceId: string;
  event: "chat" | "hands" | "polls" | "reaction";
  reaction?: { emoji: string; kind: MeetingParticipantKind; name: string; userId?: string; seq: number };
}

const enc = encodeURIComponent;

/** Member routes (relative to /api). */
export const meetingLivePaths = {
  base: (company: string, meeting: string, occurrence: string) =>
    `/companies/${enc(company)}/meetings/${enc(meeting)}/occurrences/${enc(occurrence)}`,
  live: (company: string, meeting: string, occurrence: string, chatAfter = 0, reactionAfter = 0) =>
    `${meetingLivePaths.base(company, meeting, occurrence)}/live?chatAfter=${chatAfter}&reactionAfter=${reactionAfter}`,
  chat: (company: string, meeting: string, occurrence: string) => `${meetingLivePaths.base(company, meeting, occurrence)}/chat`,
  raise: (company: string, meeting: string, occurrence: string) => `${meetingLivePaths.base(company, meeting, occurrence)}/hands/raise`,
  lower: (company: string, meeting: string, occurrence: string) => `${meetingLivePaths.base(company, meeting, occurrence)}/hands/lower`,
  reactions: (company: string, meeting: string, occurrence: string) =>
    `${meetingLivePaths.base(company, meeting, occurrence)}/reactions`,
  polls: (company: string, meeting: string, occurrence: string) => `${meetingLivePaths.base(company, meeting, occurrence)}/polls`,
  vote: (company: string, meeting: string, occurrence: string, poll: string) =>
    `${meetingLivePaths.base(company, meeting, occurrence)}/polls/${enc(poll)}/vote`,
  close: (company: string, meeting: string, occurrence: string, poll: string) =>
    `${meetingLivePaths.base(company, meeting, occurrence)}/polls/${enc(poll)}/close`,
  removeLine: (company: string, meeting: string, occurrence: string, line: string) =>
    `${meetingLivePaths.base(company, meeting, occurrence)}/chat/${enc(line)}/remove`,
};

/** Guest routes (relative to /api); nothing in them names a company or meeting. */
export const guestLivePaths = {
  live: (chatAfter = 0, reactionAfter = 0) => `/meeting-guest/live?chatAfter=${chatAfter}&reactionAfter=${reactionAfter}`,
  chat: "/meeting-guest/chat",
  raise: "/meeting-guest/hands/raise",
  lower: "/meeting-guest/hands/lower",
  reactions: "/meeting-guest/reactions",
  vote: (poll: string) => `/meeting-guest/polls/${enc(poll)}/vote`,
};

/**
 * The transport a panel talks through: members use the member API client,
 * guests guestRequest. Both resolve to the parsed JSON body or throw an error
 * carrying a `code`.
 */
export interface MeetingLiveTransport {
  get(path: string): Promise<unknown>;
  post(path: string, body: unknown): Promise<unknown>;
}

/** The routes of one occurrence for a member or for the guest. */
export function meetingLiveRoutes(
  target: { kind: "member"; company: string; meeting: string; occurrence: string } | { kind: "guest" },
) {
  if (target.kind === "guest") {
    return {
      live: guestLivePaths.live,
      chat: guestLivePaths.chat,
      raise: guestLivePaths.raise,
      lower: guestLivePaths.lower,
      reactions: guestLivePaths.reactions,
      polls: "",
      vote: guestLivePaths.vote,
      close: (_poll: string) => "",
      removeLine: (_line: string) => "",
    };
  }
  const { company, meeting, occurrence } = target;
  return {
    live: (chatAfter = 0, reactionAfter = 0) => meetingLivePaths.live(company, meeting, occurrence, chatAfter, reactionAfter),
    chat: meetingLivePaths.chat(company, meeting, occurrence),
    raise: meetingLivePaths.raise(company, meeting, occurrence),
    lower: meetingLivePaths.lower(company, meeting, occurrence),
    reactions: meetingLivePaths.reactions(company, meeting, occurrence),
    polls: meetingLivePaths.polls(company, meeting, occurrence),
    vote: (poll: string) => meetingLivePaths.vote(company, meeting, occurrence, poll),
    close: (poll: string) => meetingLivePaths.close(company, meeting, occurrence, poll),
    removeLine: (line: string) => meetingLivePaths.removeLine(company, meeting, occurrence, line),
  };
}

// --- Validation (mirrors the server) -------------------------------------------

export function meetingChatProblem(body: string): string {
  if (!body.trim()) return "Write a message first.";
  if ([...body].length > MEETING_CHAT_MAX) return `Keep messages under ${MEETING_CHAT_MAX.toLocaleString("en")} characters.`;
  return "";
}

/** The shared poll rule: a question and 2–10 unique options of up to 120 characters. */
export function meetingPollProblem(question: string, options: readonly string[]): string {
  if (!question.trim()) return "Ask a question.";
  if (question.length > MEETING_POLL_QUESTION_MAX) return `Keep the question under ${MEETING_POLL_QUESTION_MAX} characters.`;
  const cleaned = options.map((o) => o.trim()).filter(Boolean);
  if (cleaned.length < 2 || cleaned.length > 10) return "Give 2 to 10 options.";
  if (new Set(cleaned).size !== cleaned.length) return "Options must be different.";
  if (cleaned.some((o) => o.length > MEETING_POLL_OPTION_MAX)) return `Keep options under ${MEETING_POLL_OPTION_MAX} characters.`;
  return "";
}

/** The create request: trimmed, empty options dropped. */
export function meetingPollRequest(retryKey: string, question: string, options: readonly string[]) {
  return { retryKey, question: question.trim(), options: options.map((o) => o.trim()).filter(Boolean) };
}

export function isMeetingReaction(emoji: string): boolean {
  return MEETING_REACTIONS.some((r) => r.emoji === emoji);
}

export function meetingReactionName(emoji: string): string {
  return MEETING_REACTIONS.find((r) => r.emoji === emoji)?.name ?? emoji;
}

// --- Client throttle -------------------------------------------------------------

/**
 * Keeps one person's reactions under the server limit (sliding window), so a
 * burst of taps never reaches the 429. `take` reports whether a reaction may
 * be sent now and records it.
 */
export class ReactionThrottle {
  private sent: number[] = [];
  constructor(
    private readonly limit = MEETING_REACTION_LIMIT,
    private readonly windowMs = MEETING_REACTION_WINDOW_MS,
    private readonly now: () => number = Date.now,
  ) {}

  take(): boolean {
    const t = this.now();
    this.sent = this.sent.filter((at) => t - at < this.windowMs);
    if (this.sent.length >= this.limit) return false;
    this.sent.push(t);
    return true;
  }

  /** Milliseconds until the next reaction is allowed (0 when it is). */
  waitMs(): number {
    const t = this.now();
    const live = this.sent.filter((at) => t - at < this.windowMs);
    return live.length < this.limit ? 0 : this.windowMs - (t - live[0]);
  }
}

// --- Merging -------------------------------------------------------------------

/** Appends newer chat lines (by seq) to the lines already shown and drops
 * the lines the server lists as removed. */
export function mergeChat(current: readonly MeetingChatLine[], next: readonly MeetingChatLine[], removed: readonly number[] = []): MeetingChatLine[] {
  const seen = new Set(current.map((l) => l.id));
  const gone = new Set(removed);
  return [...current, ...next.filter((l) => !seen.has(l.id))].filter((l) => !gone.has(l.seq)).sort((a, b) => a.seq - b.seq);
}

/**
 * The polling rule: the delay before the next read of the live view, or null
 * to stop. stopped: the server answered 401 or 404 (access ended); hidden:
 * the app or tab is in the background; socket: a live realtime socket is
 * connected (its frames trigger reads, so polling is only a safety net).
 */
export function meetingLivePollDelay(
  view: Pick<MeetingLiveView, "pollAfterMs" | "live"> | null,
  opts: { stopped?: boolean; hidden?: boolean; socket?: boolean } = {},
): number | null {
  if (opts.stopped || opts.hidden) return null;
  if (!view) return MEETING_LIVE_POLL_MS;
  if (view.pollAfterMs <= 0) return null;
  if (opts.socket && view.live) return Math.max(view.pollAfterMs, MEETING_SOCKET_POLL_MS);
  return view.pollAfterMs;
}

/** Whether an error means the reader's access ended (stop polling). */
export function meetingLiveAccessEnded(e: unknown): boolean {
  const status = e && typeof e === "object" && "status" in e ? Number((e as { status: unknown }).status) : 0;
  const code = e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : "";
  return status === 401 || status === 403 || status === 404 || status === 410 || code === "not_found" || code === "guest_session_ended" || code === "guest_unauthenticated";
}

/** Reactions still on screen at now (newest last), deduplicated by seq. */
export function visibleReactions(list: readonly MeetingReaction[], now: number, showMs = MEETING_REACTION_SHOW_MS): MeetingReaction[] {
  const seen = new Set<number>();
  const out: MeetingReaction[] = [];
  for (const r of list) {
    const at = Date.parse(r.at);
    if (seen.has(r.seq) || !Number.isFinite(at) || now - at >= showMs) continue;
    seen.add(r.seq);
    out.push(r);
  }
  return out;
}

export function handLabel(h: Pick<MeetingHand, "position" | "name" | "guest" | "mine">): string {
  const who = h.mine ? "You" : h.guest ? `${h.name} (guest)` : h.name || "Someone";
  return `${h.position}. ${who}`;
}

export function pollPercent(poll: Pick<MeetingPoll, "counts" | "votes">, index: number): number {
  return poll.votes > 0 ? Math.round(((poll.counts[index] ?? 0) * 100) / poll.votes) : 0;
}

export function liveStateLabel(view: Pick<MeetingLiveView, "state" | "retentionDays">): string {
  switch (view.state) {
    case "live":
      return "Live";
    case "upcoming":
      return "Opens 15 minutes before the start";
    case "cancelled":
      return "Cancelled";
    default:
      return isForever(view.retentionDays) ? "Ended · chat is kept" : `Ended · chat kept ${view.retentionDays} days`;
  }
}

/** Explains a refusal in plain words. */
export function meetingLiveErrorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case "meeting_not_live":
      return "The meeting is not open right now. Its chat can still be read.";
    case "meeting_not_admitted":
      return "Only people admitted to this meeting can do that.";
    case "meeting_host_only":
      return "Only the meeting host can do that.";
    case "reaction_rate_limited":
      return "Too many reactions. Wait a few seconds.";
    case "poll_closed":
      return "This poll is closed.";
    case "too_many_polls":
      return "This meeting already has 20 polls.";
    case "poll_audience_too_large":
      return "Polls work in meetings of up to 1,000 attendees.";
    case "guest_not_admitted":
      return "Wait until the organizer lets you in.";
    case "guest_session_ended":
    case "guest_unauthenticated":
      return "Your access to this meeting has ended.";
    case "meeting_cancelled":
      return "This meeting was cancelled.";
    default:
      return fallback;
  }
}

// --- Parsing (defensive: malformed rows are dropped) ---------------------------------

const str = (v: unknown, max = 400): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : fallback);
const kind = (v: unknown): MeetingParticipantKind | null => (v === "member" || v === "guest" ? v : null);
const STATES: readonly string[] = ["upcoming", "live", "ended", "cancelled"];

function obj(raw: unknown): Record<string, unknown> {
  return (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
}

export function parseMeetingChatLine(raw: unknown): MeetingChatLine | null {
  const v = obj(raw);
  const k = kind(v.authorKind);
  if (!str(v.id, 80) || !k || typeof v.body !== "string" || num(v.seq) < 1) return null;
  const line: MeetingChatLine = {
    id: v.id,
    seq: num(v.seq),
    authorKind: k,
    authorName: typeof v.authorName === "string" ? v.authorName : "",
    guest: k === "guest",
    mine: v.mine === true,
    body: v.body.slice(0, MEETING_CHAT_MAX * 2),
    createdAt: typeof v.createdAt === "string" ? v.createdAt : "",
  };
  if (str(v.authorId, 80)) line.authorId = v.authorId;
  if (str(v.clientMessageId, 100)) line.clientMessageId = v.clientMessageId;
  return line;
}

export function parseMeetingHand(raw: unknown): MeetingHand | null {
  const v = obj(raw);
  const k = kind(v.kind);
  if (!k || num(v.position) < 1) return null;
  const hand: MeetingHand = {
    position: num(v.position),
    kind: k,
    name: typeof v.name === "string" ? v.name : "",
    guest: k === "guest",
    mine: v.mine === true,
    raisedAt: typeof v.raisedAt === "string" ? v.raisedAt : "",
  };
  if (str(v.participantKey, 90)) hand.participantKey = v.participantKey;
  if (str(v.userId, 80)) hand.userId = v.userId;
  return hand;
}

export function parseMeetingPoll(raw: unknown): MeetingPoll | null {
  const v = obj(raw);
  if (!str(v.id, 80) || typeof v.question !== "string" || !Array.isArray(v.options)) return null;
  const options = v.options.filter((o): o is string => typeof o === "string");
  const counts = Array.isArray(v.counts) ? v.counts.map((c) => Math.max(0, num(c))) : [];
  const poll: MeetingPoll = {
    id: v.id,
    question: v.question,
    options,
    state: v.state === "closed" ? "closed" : "open",
    counts: options.map((_, i) => counts[i] ?? 0),
    votes: Math.max(0, num(v.votes)),
    audience: Math.max(0, num(v.audience)),
    myChoice: num(v.myChoice, -1),
    version: num(v.version),
    createdAt: typeof v.createdAt === "string" ? v.createdAt : "",
  };
  if (poll.myChoice < -1 || poll.myChoice >= options.length) poll.myChoice = -1;
  if (str(v.closedAt, 40)) poll.closedAt = v.closedAt;
  return poll;
}

export function parseMeetingReaction(raw: unknown): MeetingReaction | null {
  const v = obj(raw);
  const k = kind(v.kind);
  if (!k || typeof v.emoji !== "string" || !isMeetingReaction(v.emoji) || num(v.seq) < 1) return null;
  const reaction: MeetingReaction = {
    seq: num(v.seq),
    emoji: v.emoji,
    kind: k,
    name: typeof v.name === "string" ? v.name : "",
    guest: k === "guest",
    mine: v.mine === true,
    at: typeof v.at === "string" ? v.at : new Date().toISOString(),
  };
  if (str(v.userId, 80)) reaction.userId = v.userId;
  return reaction;
}

function list<T>(raw: unknown, parse: (v: unknown) => T | null): T[] {
  return (Array.isArray(raw) ? raw : []).map(parse).filter((x): x is T => x !== null);
}

export function parseMeetingLiveView(raw: unknown): MeetingLiveView | null {
  const v = obj(raw);
  const me = obj(v.me);
  const meKind = kind(me.kind);
  if (!str(v.occurrenceId, 80) || !STATES.includes(v.state as string) || !meKind) return null;
  const poll = num(v.pollAfterMs);
  return {
    occurrenceId: v.occurrenceId,
    state: v.state as MeetingLiveState,
    live: v.live === true,
    admitted: v.admitted === true,
    canHost: v.canHost === true,
    me: { kind: meKind, key: typeof me.key === "string" ? me.key : "" },
    chat: list(v.chat, parseMeetingChatLine),
    chatCursor: Math.max(0, num(v.chatCursor)),
    chatMore: v.chatMore === true,
    hands: list(v.hands, parseMeetingHand),
    polls: list(v.polls, parseMeetingPoll),
    reactions: list(v.reactions, parseMeetingReaction),
    reactionCursor: Math.max(0, num(v.reactionCursor)),
    reactionEmoji: (Array.isArray(v.reactionEmoji) ? v.reactionEmoji : []).filter(
      (e): e is string => typeof e === "string" && isMeetingReaction(e),
    ),
    retentionDays: Math.max(0, num(v.retentionDays)),
    pollAfterMs: v.pollAfterMs === 0 ? 0 : poll >= 1000 && poll <= 60000 ? poll : MEETING_LIVE_POLL_MS,
    removed: (Array.isArray(v.removed) ? v.removed : []).filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n > 0).slice(0, 500),
  };
}

/** Parses a realtime "meeting_live" frame (null when malformed). */
export function parseMeetingLiveFrame(raw: unknown): MeetingLiveFrame | null {
  const v = obj(raw);
  const event = v.event;
  if (!str(v.conversationId, 80) || !str(v.occurrenceId, 80)) return null;
  if (event !== "chat" && event !== "hands" && event !== "polls" && event !== "reaction") return null;
  const frame: MeetingLiveFrame = { conversationId: v.conversationId, occurrenceId: v.occurrenceId, event };
  if (event === "reaction") {
    const r = obj(v.reaction);
    const k = kind(r.kind);
    if (!k || typeof r.emoji !== "string" || !isMeetingReaction(r.emoji)) return null;
    frame.reaction = { emoji: r.emoji, kind: k, name: typeof r.name === "string" ? r.name : "", seq: num(r.seq) };
    if (str(r.userId, 80)) frame.reaction.userId = r.userId;
  }
  return frame;
}

/** A reaction frame as a displayable reaction (mine when userId is the viewer's). */
export function reactionFromFrame(frame: MeetingLiveFrame, viewerUserId: string, now = new Date()): MeetingReaction | null {
  const r = frame.reaction;
  if (!r) return null;
  return {
    seq: r.seq,
    emoji: r.emoji,
    kind: r.kind,
    name: r.name,
    guest: r.kind === "guest",
    mine: r.kind === "member" && !!r.userId && r.userId === viewerUserId,
    at: now.toISOString(),
    ...(r.userId ? { userId: r.userId } : {}),
  };
}

/** A fresh client message ID for one send (stable across its retries). */
export function newMeetingClientId(random: () => number = Math.random): string {
  return `mc-${Date.now().toString(36)}-${Math.floor(random() * 1e9).toString(36)}`;
}

/** One editable submission, scoped by its owning meeting component. A failed
 * request can have committed on the server, so retry the same payload with its
 * original key. Track edits independently of the payload to preserve anything
 * typed while the request was outstanding, even if the text becomes identical. */
export class MeetingDraftAttempt {
  private revision = 0;
  private pending: { id: string; payload: string } | null = null;

  edit() {
    this.revision++;
  }

  begin(payload: string) {
    if (!this.pending || this.pending.payload !== payload) {
      this.pending = { id: newMeetingClientId(), payload };
    }
    return { id: this.pending.id, revision: this.revision };
  }

  complete(attempt: { id: string; revision: number }): boolean {
    if (this.pending?.id !== attempt.id) return false;
    this.pending = null;
    return this.revision === attempt.revision;
  }
}
