// T037: meeting links and guest isolation, shared by web and mobile.
//
// The server is the authority. A guest link is an opaque invite to ONE
// meeting occurrence; the join URL carries it in the fragment
// (`/#/meet?invite=cmg_…`), which browsers never send to a server, and the
// web guest page removes it from the address bar as soon as it reads it.
// Redeeming it gives the browser a guest cookie that only the
// /api/meeting-guest surfaces accept; every other API refuses it. A redeemed
// guest waits in the lobby until the organizer admits it, and only then may
// it ask for a call grant.

import { breakoutErrorText, parseGuestBreakout, type BreakoutPlace, type GuestBreakout } from "./breakouts";
import { parseGuestModeration, type GuestModeration } from "./meetingModeration";

export type GuestState = "waiting" | "admitted" | "removed" | "left" | "ended";
export type GuestLinkState = "active" | "revoked" | "expired" | "used_up";

export const GUEST_INVITE_PREFIX = "cmg_";
export const MAX_GUEST_LINK_USES = 500;
/** A new link works for a small group. The host still lets every guest in. */
export const DEFAULT_GUEST_LINK_USES = 10;
export const MAX_GUEST_LINK_LABEL = 80;
export const MAX_GUEST_DISPLAY_NAME = 60;
export const MAX_GUEST_COMPANY = 80;
export const GUEST_LOBBY_POLL_MS = 3000;
/** Expiry choices for a new link, in minutes; null means "until the meeting ends". */
export const GUEST_LINK_EXPIRY_CHOICES: readonly (number | null)[] = [null, 60, 24 * 60, 7 * 24 * 60];

const INVITE = /^cmg_[0-9a-f]{64}$/;

/** A guest link as its organizer sees it (never with its token). */
export interface GuestLink {
  id: string;
  occurrenceId: string;
  label: string;
  state: GuestLinkState;
  maxUses: number;
  useCount: number;
  expiresAt: string;
  revokedAt?: string;
  createdAt: string;
}

/** A link just issued: the token and URL exist only in this response. */
export interface IssuedGuestLink {
  link: GuestLink;
  token: string;
  url: string;
}

/** A guest as members see it: a display name, always labelled as a guest. */
export interface MeetingGuest {
  id: string;
  occurrenceId: string;
  displayName: string;
  guest: true;
  state: GuestState;
  endReason?: string;
  version: number;
  createdAt: string;
  /** What the guest typed as its company. */
  company?: string;
  /** How often the guest asked to enter, and when it asked last. */
  requests?: number;
  requestedAt?: string;
}

/** What a usable link shows before the person enters. */
export interface GuestPreview {
  meeting: { title: string; organizerName: string; companyName: string; timeZone: string; localStart: string; startAt: string; endAt: string };
  state: "open" | "too_early" | "locked" | "full";
  opensAt: string;
  pollAfterMs: number;
  seatsFull?: boolean;
  retrySupported?: boolean;
  /** The meeting is written down. Left out by an older server. */
  minutes?: boolean;
}

/** Why the guest who holds the session has no access any more. */
export interface GuestEnded {
  reason: "rejected" | "removed" | "link_stopped" | "meeting_ended" | "meeting_cancelled" | "unavailable";
  canAskAgain: boolean;
  blocked: boolean;
}

/** The guest's own view of its meeting: nothing beyond what it needs. */
export interface GuestSession {
  guest: { id: string; displayName: string; state: GuestState; version: number; company?: string };
  meeting: {
    title: string;
    organizerName: string;
    companyName: string;
    timeZone: string;
    localStart: string;
    startAt: string;
    endAt: string;
    callActive: boolean;
    callKind?: "audio" | "video";
    recording?: "requested" | "recording" | "stopping";
  };
  pollAfterMs: number;
  /** T039: the guest's own moderation state (absent from older servers). */
  moderation?: GuestModeration;
  /** T042: where an admitted guest is (absent from older servers). */
  breakout?: GuestBreakout;
  /** While waiting: how many reminders are left and when the next is allowed (absent from older servers). */
  reminder?: { left: number; nextAt: string };
}

export interface GuestCallConnection {
  token: string;
  url: string;
  expiresAt: string;
  call: { id: string; kind: "audio" | "video"; state: string; version: number };
  /** T042: the place this connection is for. */
  place?: BreakoutPlace | null;
  /** T039: what the token may publish (absent from older servers). */
  publishSources?: string[];
}

const enc = encodeURIComponent;
/** Member (organizer and room reader) routes. */
export const guestLinkPaths = {
  links: (company: string, meeting: string, occurrence?: string, historyCursor?: string) =>
    `/companies/${enc(company)}/meetings/${enc(meeting)}/guest-links` +
    (occurrence ? `?occurrenceId=${enc(occurrence)}` : "") +
    (historyCursor ? `${occurrence ? "&" : "?"}historyCursor=${enc(historyCursor)}` : ""),
  revoke: (company: string, meeting: string, link: string) =>
    `/companies/${enc(company)}/meetings/${enc(meeting)}/guest-links/${enc(link)}/revoke`,
  guests: (company: string, meeting: string, occurrence: string, historyCursor?: string) =>
    `/companies/${enc(company)}/meetings/${enc(meeting)}/guests?occurrenceId=${enc(occurrence)}` +
    (historyCursor ? `&historyCursor=${enc(historyCursor)}` : ""),
  admit: (company: string, meeting: string, guest: string) =>
    `/companies/${enc(company)}/meetings/${enc(meeting)}/guests/${enc(guest)}/admit`,
  remove: (company: string, meeting: string, guest: string) =>
    `/companies/${enc(company)}/meetings/${enc(meeting)}/guests/${enc(guest)}/remove`,
  /** Takes a "no" to a waiting guest back, within 30 seconds. Body: { expectedVersion }. */
  undo: (company: string, meeting: string, guest: string) =>
    `/companies/${enc(company)}/meetings/${enc(meeting)}/guests/${enc(guest)}/undo`,
};

/** Guest routes (relative to /api). Nothing in them names a company or meeting. */
export const guestPaths = {
  preview: "/meeting-guest/preview",
  redeem: "/meeting-guest/redeem",
  remind: "/meeting-guest/remind",
  askAgain: "/meeting-guest/ask-again",
  session: "/meeting-guest/session",
  callToken: "/meeting-guest/call/token",
  leave: "/meeting-guest/leave",
};

/** The issue request body for a new link. */
export function guestLinkRequest(input: {
  occurrenceId: string;
  maxUses: number;
  expiresInMinutes: number | null;
  label: string;
}): Record<string, unknown> {
  const body: Record<string, unknown> = { occurrenceId: input.occurrenceId, maxUses: input.maxUses };
  if (input.expiresInMinutes !== null) body.expiresInMinutes = input.expiresInMinutes;
  const label = input.label.trim();
  if (label) body.label = label;
  return body;
}

export function guestLinkProblem(maxUses: number, label: string): string {
  if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > MAX_GUEST_LINK_USES)
    return `A link can be used 1 to ${MAX_GUEST_LINK_USES} times.`;
  if ([...label.trim()].length > MAX_GUEST_LINK_LABEL) return `Keep the label under ${MAX_GUEST_LINK_LABEL} characters.`;
  return "";
}

// Control (Cc) and format (Cf) characters, bidi overrides included, as the server refuses them.
const CONTROL = /[\p{Cc}\p{Cf}]/u;

/** Mirrors the server's display name rule; "" when the name is acceptable. */
export function guestNameProblem(name: string): string {
  const v = name.trim();
  if (!v) return "Enter the name others will see.";
  if ([...v].length > MAX_GUEST_DISPLAY_NAME) return `Use at most ${MAX_GUEST_DISPLAY_NAME} characters.`;
  if (CONTROL.test(v)) return "Use letters, numbers and punctuation only.";
  return "";
}

/** Mirrors the server's rule for the optional company; "" when it is acceptable. */
export function guestCompanyProblem(company: string): string {
  const v = company.trim();
  if ([...v].length > MAX_GUEST_COMPANY) return `Use at most ${MAX_GUEST_COMPANY} characters.`;
  if (CONTROL.test(v)) return "Use letters, numbers and punctuation only.";
  return "";
}

/** The invite in a join URL fragment, or "" (malformed invites are ignored). */
export function guestInviteFromHash(hash: string): string {
  const [view, query = ""] = hash.replace(/^#\/?/, "").split("?", 2);
  if (view !== "meet") return "";
  const invite = new URLSearchParams(query).get("invite") ?? "";
  return INVITE.test(invite) ? invite : "";
}

/** The guest page: the join link, or the lobby after the invite was consumed. */
export function isGuestMeetingHash(hash: string): boolean {
  return hash.replace(/^#\/?/, "").split("?")[0] === "meet";
}

/** How a participant is shown to everyone: guests always carry the label. */
export function guestDisplayLabel(displayName: string): string {
  return `${displayName} (guest)`;
}

/** A call participant is a meeting guest (its provider identity says so). */
export function isGuestIdentity(identity: string | undefined): boolean {
  return typeof identity === "string" && identity.startsWith("guest.");
}

/** Somebody took this guest out. Without this the visit ended by itself, for example with the meeting. */
export const guestTakenOut = ({ endReason }: Pick<MeetingGuest, "endReason">) => !endReason || endReason === "removed";

export function guestStateLabel(g: Pick<MeetingGuest, "state" | "endReason">): string {
  switch (g.state) {
    case "waiting":
      return "Waiting in the lobby";
    case "admitted":
      return "Approved";
    case "left":
      return "Left";
    case "removed":
      if (g.endReason === "denied") return "Rejected";
      if (g.endReason === "link_revoked") return "Link revoked";
      return guestTakenOut(g) ? "Removed" : "Access ended";
    default:
      return "Access ended";
  }
}

export function guestLinkStateLabel(state: GuestLinkState): string {
  return { active: "Active", revoked: "Revoked", expired: "Expired", used_up: "Used up" }[state];
}

/** The issuance response carries the URL once; a later list may retire it. */
export function guestLinkShareable(link: GuestLink, current: readonly GuestLink[] = [], now = Date.now()): boolean {
  const latest = current.find((item) => item.id === link.id) ?? link;
  return latest.state === "active" && !latest.revokedAt && latest.useCount < latest.maxUses && new Date(latest.expiresAt).getTime() > now;
}

/** Explains a guest-surface refusal in plain words. */
export function guestErrorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case "invite_unavailable":
      return "This link may have expired, been revoked, or reached its use limit. Ask the organizer for a new link if the meeting is still open.";
    case "meeting_not_open":
      return "This meeting opens 15 minutes before it starts. Use your link again then.";
    case "lobby_full":
      return "This meeting has no room for more guests.";
    case "too_many_attempts":
      return "Too many attempts. Try again in 15 minutes.";
    case "guest_session_ended":
    case "guest_unauthenticated":
      return "Your access to this meeting has ended.";
    case "guest_not_admitted":
      return "Wait until the organizer lets you in.";
    case "guest_blocked":
      return "The host did not let you in. You cannot ask again with this link.";
    case "remind_too_soon":
      return "You can remind the host again in a moment.";
    case "remind_limit":
      return "You reminded the host three times. Please wait.";
    case "guest_undo_expired":
      return "This can no longer be undone. The guest can ask again.";
    case "meeting_not_started":
      return "The organizer has not started the meeting yet.";
    case "meeting_host_absent":
      return "Nobody from the meeting is in the call right now. Wait here and try again.";
    case "guest_links_unconfigured":
      return "Guest links need the server's public address. Ask your administrator.";
    case "call_provider_unavailable":
      return "The call service is not answering. Try again in a moment.";
    case "calls_unconfigured":
      return "Calling is not available on this server.";
    case "too_many_guest_links":
      return "This meeting already has 20 open guest links. Revoke one first.";
    case "guest_link_revoked":
      return "This link was already revoked.";
    case "guests_off":
      return "Guests are switched off for this company.";
    case "guest_not_waiting":
      return "This guest is no longer waiting.";
    case "guest_not_active":
      return "This guest already left or was removed.";
    default:
      return code?.startsWith("breakout") ? breakoutErrorText(code, fallback) : fallback;
  }
}

// --- Parsing (defensive: unknown or malformed rows are dropped) -------------

const str = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0);
const GUEST_STATES: readonly string[] = ["waiting", "admitted", "removed", "left", "ended"];
const LINK_STATES: readonly string[] = ["active", "revoked", "expired", "used_up"];

export function parseGuestLink(raw: unknown): GuestLink | null {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!str(v.id, 80) || !str(v.occurrenceId, 80) || !LINK_STATES.includes(v.state as string) || !str(v.expiresAt, 40)) return null;
  const link: GuestLink = {
    id: v.id,
    occurrenceId: v.occurrenceId,
    label: typeof v.label === "string" ? v.label.slice(0, MAX_GUEST_LINK_LABEL) : "",
    state: v.state as GuestLinkState,
    maxUses: int(v.maxUses),
    useCount: int(v.useCount),
    expiresAt: v.expiresAt,
    createdAt: str(v.createdAt, 40) ? v.createdAt : "",
  };
  if (str(v.revokedAt, 40)) link.revokedAt = v.revokedAt;
  return link;
}

export function parseIssuedGuestLink(raw: unknown): IssuedGuestLink | null {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const link = parseGuestLink(v.link);
  if (!link || typeof v.token !== "string" || !INVITE.test(v.token) || !str(v.url, 2000)) return null;
  return { link, token: v.token, url: v.url };
}

export function parseGuestLinkPage(raw: unknown) {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    links: parseGuestLinks(value),
    nextLinkCursor: typeof value.nextHistoryCursor === "string" && value.nextHistoryCursor.length <= 80 ? value.nextHistoryCursor : "",
  };
}

export function mergeGuestLinkPages(first: GuestLink[], older: GuestLink[]) {
  const current = new Set(first.map((link) => link.id));
  return first.concat(older.filter((link) => !current.has(link.id)));
}

export function parseGuestLinks(raw: unknown): GuestLink[] {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return (Array.isArray(v.links) ? v.links : []).map(parseGuestLink).filter((l): l is GuestLink => l !== null);
}

export function parseMeetingGuest(raw: unknown): MeetingGuest | null {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  // A row the server did not mark as a guest is never shown as one.
  if (v.guest !== true || !str(v.id, 80) || !str(v.displayName, 400) || !GUEST_STATES.includes(v.state as string)) return null;
  const g: MeetingGuest = {
    id: v.id,
    occurrenceId: str(v.occurrenceId, 80) ? v.occurrenceId : "",
    displayName: v.displayName,
    guest: true,
    state: v.state as GuestState,
    version: int(v.version),
    createdAt: str(v.createdAt, 40) ? v.createdAt : "",
  };
  if (str(v.endReason, 40)) g.endReason = v.endReason;
  if (str(v.company, 400)) g.company = v.company;
  if (int(v.requests) > 0) g.requests = int(v.requests);
  if (str(v.requestedAt, 40)) g.requestedAt = v.requestedAt;
  return g;
}

export function parseMeetingGuests(raw: unknown): MeetingGuest[] {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return (Array.isArray(v.guests) ? v.guests : []).map(parseMeetingGuest).filter((g): g is MeetingGuest => g !== null);
}

export function parseGuestHistoryPage(raw: unknown): { guests: MeetingGuest[]; nextHistoryCursor: string } {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { guests: parseMeetingGuests(raw), nextHistoryCursor: str(v.nextHistoryCursor, 80) ? v.nextHistoryCursor : "" };
}

/** Re-read guests take precedence over older pages, including re-admissions. */
export function mergeMeetingGuestPages(current: MeetingGuest[], older: MeetingGuest[]): MeetingGuest[] {
  const seen = new Set(current.map((guest) => guest.id));
  return [...current, ...older.filter((guest) => !seen.has(guest.id))];
}

const PREVIEW_STATES: readonly string[] = ["open", "too_early", "locked", "full"];
const ENDED_REASONS: readonly string[] = ["rejected", "removed", "link_stopped", "meeting_ended", "meeting_cancelled", "unavailable"];

export function parseGuestPreview(raw: unknown): GuestPreview | null {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const m = (v.meeting && typeof v.meeting === "object" ? v.meeting : {}) as Record<string, unknown>;
  if (!str(m.title) || !str(m.startAt, 40) || !str(m.endAt, 40) || !PREVIEW_STATES.includes(v.state as string)) return null;
  return {
    meeting: {
      title: m.title,
      organizerName: typeof m.organizerName === "string" ? m.organizerName : "",
      companyName: typeof m.companyName === "string" ? m.companyName : "",
      timeZone: str(m.timeZone, 64) ? m.timeZone : "UTC",
      localStart: typeof m.localStart === "string" ? m.localStart : "",
      startAt: m.startAt,
      endAt: m.endAt,
    },
    state: v.state as GuestPreview["state"],
    ...(v.seatsFull === true ? { seatsFull: true } : {}),
    opensAt: str(v.opensAt, 40) ? v.opensAt : "",
    pollAfterMs: Math.max(10_000, int(v.pollAfterMs) || 60_000),
    ...(v.retrySupported === true ? { retrySupported: true } : {}),
    ...(v.minutes === true ? { minutes: true } : {}),
  };
}

/** The `ended` field beside a guest_session_ended error (absent from older servers and for strangers). */
export function parseGuestEnded(raw: unknown): GuestEnded | null {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!ENDED_REASONS.includes(v.reason as string)) return null;
  return { reason: v.reason as GuestEnded["reason"], canAskAgain: v.canAskAgain === true, blocked: v.blocked === true };
}

export function parseGuestSession(raw: unknown): GuestSession | null {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const g = (v.guest && typeof v.guest === "object" ? v.guest : {}) as Record<string, unknown>;
  const m = (v.meeting && typeof v.meeting === "object" ? v.meeting : {}) as Record<string, unknown>;
  if (!str(g.id, 80) || !str(g.displayName, 400) || !GUEST_STATES.includes(g.state as string)) return null;
  if (!str(m.title) || !str(m.startAt, 40) || !str(m.endAt, 40)) return null;
  const poll = int(v.pollAfterMs);
  const r = (v.reminder && typeof v.reminder === "object" ? v.reminder : {}) as Record<string, unknown>;
  return {
    guest: { id: g.id, displayName: g.displayName, state: g.state as GuestState, version: int(g.version), ...(str(g.company, 400) ? { company: g.company } : {}) },
    meeting: {
      title: m.title,
      organizerName: typeof m.organizerName === "string" ? m.organizerName : "",
      companyName: typeof m.companyName === "string" ? m.companyName : "",
      timeZone: str(m.timeZone, 64) ? m.timeZone : "UTC",
      localStart: typeof m.localStart === "string" ? m.localStart : "",
      startAt: m.startAt,
      endAt: m.endAt,
      callActive: m.callActive === true,
      ...(m.callKind === "audio" || m.callKind === "video" ? { callKind: m.callKind } : {}),
      ...(m.recording === "requested" || m.recording === "recording" || m.recording === "stopping" ? { recording: m.recording } : {}),
    },
    pollAfterMs: poll >= 1000 && poll <= 60000 ? poll : GUEST_LOBBY_POLL_MS,
    ...(v.moderation && typeof v.moderation === "object" ? { moderation: parseGuestModeration(v.moderation) } : {}),
    ...(v.breakout && typeof v.breakout === "object" ? { breakout: parseGuestBreakout(v.breakout) } : {}),
    ...(str(r.nextAt, 40) ? { reminder: { left: Math.max(0, int(r.left)), nextAt: r.nextAt } } : {}),
  };
}

// --- Guest requests ------------------------------------------------------------
//
// Guest requests never go through the member API client: a refusal of a
// guest credential must not look like the member's own session ending.

export class GuestRequestError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    /** Why the session ended, when the server says so. */
    public ended: GuestEnded | null = null,
    public retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "GuestRequestError";
  }
}

export async function guestRequest<T>(
  fetchImpl: typeof fetch,
  apiBase: string,
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(`${apiBase.replace(/\/$/, "")}/api${path}`, {
      method: options.method ?? "GET",
      credentials: "include",
      signal: options.signal,
      headers: options.body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new GuestRequestError("Cannot reach the server. Check the connection and retry.", 0, "network");
  }
  if (!response.ok) {
    let code = "request_failed";
    let message = `Request failed (${response.status}).`;
    let ended: GuestEnded | null = null;
    try {
      const body = (await response.json()) as { error?: { code?: string; message?: string }; ended?: unknown };
      ended = parseGuestEnded(body.ended);
      code = body.error?.code || code;
      message = body.error?.message || message;
    } catch {
      /* non-JSON proxy error */
    }
    const retry = response.headers.get("Retry-After");
    const delay = retry === null ? NaN : /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
    throw new GuestRequestError(guestErrorText(code, message), response.status, code, ended,
      Number.isFinite(delay) ? Math.max(0, delay) : null);
  }
  return (await response.json()) as T;
}
