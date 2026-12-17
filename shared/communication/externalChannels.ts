// T052: controlled external shared channels, shared by web and mobile.
//
// The pilot is off by default behind the tenant flag external_channels. With
// the flag off the server answers every path below with 404 and sends no
// external labels, so clients show nothing.
//
// The server is the authority. One company admin gives one outside person
// access to one channel. The person is never a company member: it opens an
// invitation link (`/#/external?invite=xgi_…`, the token in the fragment, which
// browsers never send to a server), reads a notice, accepts explicitly, and
// gets a cookie that only the /api/external surfaces accept.

/** Set by the server on a message whose author is outside the company. */
export interface ExternalAuthor {
  name: string;
  organization?: string;
}

export type ExternalGuestState = "invited" | "active" | "ended";
export type ExternalHistory = "from_acceptance" | "full";

/** An external guest as members of the channel see it. */
export interface ExternalGuest {
  id: string;
  name: string;
  organization: string;
  state: ExternalGuestState;
  expiresAt: string;
  acceptedAt?: string;
  /** Managers only. */
  history?: ExternalHistory;
  inviteExpiresAt?: string;
  endReason?: string;
}

export interface ExternalGuestList {
  guests: ExternalGuest[];
  /** A company admin in this channel. */
  canManage: boolean;
  /** canManage, and the room is an open channel. */
  canInvite: boolean;
  maxDays: number;
  defaultDays: number;
}

/** A new invitation. Its link exists only in this response. */
export interface IssuedExternalInvitation {
  guest: ExternalGuest;
  url: string;
}

export const EXTERNAL_FEATURE = "external_channels";
export const EXTERNAL_BADGE = "External";
export const EXTERNAL_CHANNEL_BADGE = "Shared externally";
/** Shown in the channel, and above the composer of everyone who posts in it. */
export const EXTERNAL_CHANNEL_NOTICE =
  "People outside your company can read this channel. Do not post anything they should not see.";
export const EXTERNAL_NOTICE_VERSION = 1;
export const MAX_EXTERNAL_NAME = 60;
export const MAX_EXTERNAL_ORGANIZATION = 80;
export const EXTERNAL_DAY_CHOICES: readonly number[] = [1, 7, 30, 90];

const enc = encodeURIComponent;

/** Company-relative member paths. */
export const externalGuestsPath = (conversationId: string) => `/conversations/${enc(conversationId)}/external-guests`;
export const externalRevokePath = (conversationId: string, guestId: string) =>
  `${externalGuestsPath(conversationId)}/${enc(guestId)}/revoke`;
export const tenantFeaturesPath = "/connect/v2/features";
export const externalFeaturePath = `${tenantFeaturesPath}/${EXTERNAL_FEATURE}`;

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** Whether the pilot is on, and whether this person may switch it. */
export function parseExternalFeature(raw: unknown): { on: boolean; canManage: boolean } {
  const features = isObject(raw) && isObject(raw.features) ? raw.features : {};
  return { on: features.externalChannels === true, canManage: isObject(raw) && raw.canManage === true };
}

function parseGuest(raw: unknown): ExternalGuest | null {
  if (!isObject(raw) || !text(raw.id) || !text(raw.name)) return null;
  const state = raw.state === "invited" || raw.state === "active" ? raw.state : "ended";
  const guest: ExternalGuest = { id: text(raw.id), name: text(raw.name), organization: text(raw.organization), state, expiresAt: text(raw.expiresAt) };
  if (text(raw.acceptedAt)) guest.acceptedAt = text(raw.acceptedAt);
  if (raw.history === "full" || raw.history === "from_acceptance") guest.history = raw.history;
  if (text(raw.inviteExpiresAt)) guest.inviteExpiresAt = text(raw.inviteExpiresAt);
  if (text(raw.endReason)) guest.endReason = text(raw.endReason);
  return guest;
}

export function parseExternalGuests(raw: unknown): ExternalGuestList {
  const body = isObject(raw) ? raw : {};
  const guests = (Array.isArray(body.guests) ? body.guests : []).map(parseGuest).filter((g): g is ExternalGuest => !!g);
  return {
    guests,
    canManage: body.canManage === true,
    canInvite: body.canInvite === true,
    maxDays: typeof body.maxDays === "number" ? body.maxDays : 90,
    defaultDays: typeof body.defaultDays === "number" ? body.defaultDays : 30,
  };
}

export function parseIssuedInvitation(raw: unknown): IssuedExternalInvitation | null {
  if (!isObject(raw)) return null;
  const guest = parseGuest(raw.guest);
  return guest && text(raw.url) ? { guest, url: text(raw.url) } : null;
}

const END_REASONS: Record<string, string> = {
  revoked: "Access revoked",
  left: "Left the channel",
  declined: "Declined the invitation",
  expired: "Access expired",
  channel_closed: "Channel archived",
  sponsor_unavailable: "The inviting admin no longer has access",
  feature_off: "External sharing was switched off",
  guests_not_allowed: "The company no longer allows guests",
};

export function externalGuestStateText(g: ExternalGuest): string {
  if (g.state === "invited") return "Invited, has not accepted yet";
  if (g.state === "active") return "Can read and post";
  return END_REASONS[g.endReason ?? ""] ?? "Access ended";
}

/** The problem with a new invitation, or "" when it can be sent. */
export function externalInviteProblem(name: string, organization: string): string {
  const n = name.trim();
  const o = organization.trim();
  if (!n || [...n].length > MAX_EXTERNAL_NAME) return `Enter the person's name (up to ${MAX_EXTERNAL_NAME} characters).`;
  if (!o || [...o].length > MAX_EXTERNAL_ORGANIZATION)
    return `Enter the person's organization (up to ${MAX_EXTERNAL_ORGANIZATION} characters).`;
  return "";
}

/** "External · Vendor Ltd": the badge beside an external author's name. */
export function externalBadge(author: ExternalAuthor): string {
  return author.organization ? `${EXTERNAL_BADGE} · ${author.organization}` : EXTERNAL_BADGE;
}

/** A single-line name that always says the person is external. */
export function externalAuthorName(author: ExternalAuthor): string {
  return `${author.name} (${externalBadge(author)})`;
}

/**
 * Adds external authors to a room's name map, already labelled, so every place
 * that resolves a sender (timeline, threads, export, screen-reader labels)
 * shows them as external and never as a company member. An external author
 * never replaces a member's name.
 */
export function withExternalNames(
  names: Record<string, string>,
  messages: readonly ({ senderId: string; external?: ExternalAuthor } | null | undefined)[],
): Record<string, string> {
  let out = names;
  for (const m of messages) {
    if (!m?.external || out[m.senderId]) continue;
    if (out === names) out = { ...names };
    out[m.senderId] = externalAuthorName(m.external);
  }
  return out;
}

// --- The guest's own page -------------------------------------------------------------

export interface ExternalInvitation {
  company: string;
  channel: string;
  invitedBy: string;
  name: string;
  organization: string;
  history: ExternalHistory;
  expiresAt: string;
}

export interface ExternalSession {
  channel: ExternalInvitation;
  canPost: boolean;
}

export interface ExternalFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface ExternalMessage {
  id: string;
  sequence: number;
  revision: number;
  author: { name: string; kind: "you" | "external" | "member"; organization?: string };
  body: string;
  replyToId?: string;
  removed?: boolean;
  createdAt: string;
  files: ExternalFile[];
  /** Attachments that are no longer offered, without their names. */
  unavailableFiles?: number;
}

/** Guest paths. None carries a company, channel or guest id. */
export const externalPaths = {
  invitation: "/external/invitation",
  accept: "/external/accept",
  decline: "/external/decline",
  session: "/external/session",
  leave: "/external/leave",
  messages: (limit: number, before?: number) => `/external/messages?limit=${limit}${before ? `&before=${before}` : ""}`,
  send: "/external/messages",
  media: "/external/media",
  upload: (id: string) => `/external/media/${enc(id)}/upload`,
  finalize: (id: string) => `/external/media/${enc(id)}/finalize`,
  download: (id: string) => `/external/media/${enc(id)}/download`,
  stream: "/external/stream",
};

const INVITE = /^xgi_[0-9a-f]{64}$/;

export function isExternalChannelHash(hash: string): boolean {
  return /^#\/external(\?|$)/.test(hash);
}

export function externalInviteFromHash(hash: string): string {
  if (!isExternalChannelHash(hash)) return "";
  const token = new URLSearchParams(hash.slice(hash.indexOf("?") + 1)).get("invite") ?? "";
  return INVITE.test(token) ? token : "";
}

export class ExternalRequestError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
  ) {
    super(message);
    this.name = "ExternalRequestError";
  }
}

/**
 * The guest page's own request function. It never uses the member API client,
 * so a refused guest credential can never look like a member signing out.
 */
export async function externalRequest<T>(
  fetchImpl: typeof fetch,
  apiBase: string,
  path: string,
  options: { method?: string; body?: unknown; raw?: BodyInit } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(`${apiBase}/api${path}`, {
      method: options.method ?? "GET",
      credentials: "include",
      headers: options.body === undefined ? {} : { "Content-Type": "application/json" },
      body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
    });
  } catch {
    throw new ExternalRequestError("No connection. Check your network and retry.", 0, "network");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = isObject(body) && isObject(body.error) ? body.error : {};
    throw new ExternalRequestError(text(error.message) || "The request failed. Retry.", response.status, text(error.code) || "failed");
  }
  return body as T;
}

export function parseExternalInvitation(raw: unknown): ExternalInvitation | null {
  if (!isObject(raw) || !text(raw.channel) || !text(raw.company) || !text(raw.name)) return null;
  return {
    company: text(raw.company),
    channel: text(raw.channel),
    invitedBy: text(raw.invitedBy),
    name: text(raw.name),
    organization: text(raw.organization),
    history: raw.history === "full" ? "full" : "from_acceptance",
    expiresAt: text(raw.expiresAt),
  };
}

export function parseExternalSession(raw: unknown): ExternalSession | null {
  if (!isObject(raw)) return null;
  const channel = parseExternalInvitation(raw.channel);
  return channel ? { channel, canPost: raw.canPost === true } : null;
}

export function parseExternalMessages(raw: unknown): { messages: ExternalMessage[]; hasMore: boolean } {
  const body = isObject(raw) ? raw : {};
  const messages: ExternalMessage[] = [];
  for (const m of Array.isArray(body.messages) ? body.messages : []) {
    if (!isObject(m) || !text(m.id) || typeof m.sequence !== "number" || !isObject(m.author)) continue;
    const kind = m.author.kind === "you" || m.author.kind === "external" ? m.author.kind : "member";
    messages.push({
      id: text(m.id),
      sequence: m.sequence,
      revision: typeof m.revision === "number" ? m.revision : 1,
      author: { name: text(m.author.name), kind, ...(text(m.author.organization) ? { organization: text(m.author.organization) } : {}) },
      body: text(m.body),
      ...(text(m.replyToId) ? { replyToId: text(m.replyToId) } : {}),
      ...(m.removed === true ? { removed: true } : {}),
      createdAt: text(m.createdAt),
      ...(typeof m.unavailableFiles === "number" && m.unavailableFiles > 0 ? { unavailableFiles: m.unavailableFiles } : {}),
      files: (Array.isArray(m.files) ? m.files : [])
        .filter(isObject)
        .filter((f) => text(f.id))
        .map((f) => ({ id: text(f.id), name: text(f.name) || "File", mimeType: text(f.mimeType), size: typeof f.size === "number" ? f.size : 0 })),
    });
  }
  return { messages, hasMore: body.hasMore === true };
}

/** What the guest agrees to (EXTERNAL_NOTICE_VERSION). Change both together. */
export function externalConsentPoints(v: ExternalInvitation, expires: string): string[] {
  return [
    `You join as ${v.name} (${v.organization}). Everyone in the channel sees you labelled as external.`,
    `You can read and post in “${v.channel}” only. You cannot see other channels, people, tasks or files of ${v.company}.`,
    v.history === "full"
      ? "You can read the messages already posted in this channel."
      : "You can read messages posted after you accept.",
    `What you post and upload stays with ${v.company}, also after your access ends.`,
    `Your access ends on ${expires}. ${v.company} can end it earlier, and you can leave at any time.`,
  ];
}
