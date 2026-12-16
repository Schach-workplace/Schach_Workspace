// Connect 2.0 T020: join/leave, invitations and public bans, shared by the web
// and mobile clients. The server decides every right; these helpers only read
// its answers, build requests and keep one small per-company cache.

/** T002.01: history a public channel member reads. */
export type HistoryVisibility = "full" | "from_join";

/** Membership rights in GET /conversations/{id} "permissions" (T020, additive). */
export interface MembershipPermissions {
  join?: boolean;
  leave?: boolean;
  invite?: boolean;
  ban?: boolean;
  joined?: boolean;
  setHistoryVisibility?: boolean;
  /** Per direction: to from_join (owner or leadership), to full (leadership). */
  setHistoryFromJoin?: boolean;
  setHistoryFull?: boolean;
  manage?: boolean;
}

export interface MembershipActions {
  /** The user follows the room (holds an active membership). */
  joined: boolean;
  canJoin: boolean;
  canLeave: boolean;
  canInvite: boolean;
  canBan: boolean;
  /** Some visibility change is allowed (either direction). */
  canSetHistoryVisibility: boolean;
  canSetHistoryFromJoin: boolean;
  canSetHistoryFull: boolean;
}

interface RoomLike {
  kind?: string;
  public?: boolean;
  archived?: boolean;
}

/**
 * The membership actions to offer. A server without T020 sends none of these
 * keys: then nothing new is offered (older servers keep the existing
 * add/remove participant flow), and a room the user can open counts as joined.
 */
export function membershipActions(
  permissions: MembershipPermissions | undefined,
  room: RoomLike = {},
): MembershipActions {
  const p = permissions ?? {};
  const known = typeof p.joined === "boolean";
  return {
    joined: known ? p.joined === true : true,
    canJoin: p.join === true && room.archived !== true,
    canLeave: p.leave === true && room.kind !== "dm",
    canInvite: p.invite === true && room.public !== true && room.kind !== "dm",
    canBan: p.ban === true && room.public === true,
    ...historyRights(p, room.public === true),
  };
}

function historyRights(p: MembershipPermissions, isPublic: boolean) {
  // A server that predates the per-direction keys only reported the
  // owner's right (to from_join).
  const perDirection = typeof p.setHistoryFull === "boolean" || typeof p.setHistoryFromJoin === "boolean";
  const fromJoin = isPublic && (perDirection ? p.setHistoryFromJoin === true : p.setHistoryVisibility === true);
  const full = isPublic && perDirection && p.setHistoryFull === true;
  return { canSetHistoryVisibility: fromJoin || full, canSetHistoryFromJoin: fromJoin, canSetHistoryFull: full };
}

/** Whether the user may switch the room's history visibility to `next`. */
export function canChooseHistoryVisibility(actions: MembershipActions, next: HistoryVisibility): boolean {
  return next === "full" ? actions.canSetHistoryFull : actions.canSetHistoryFromJoin;
}

/**
 * Whether to show the visibility control at all: only when the user may
 * change it away from its current value (otherwise the one choice would be
 * refused by the server).
 */
export function showHistoryVisibilityControl(actions: MembershipActions, current: HistoryVisibility): boolean {
  return canChooseHistoryVisibility(actions, current === "full" ? "from_join" : "full");
}

/** The visibility of a room; older servers send none, which means full. */
export function historyVisibilityOf(room: { historyVisibility?: string } | undefined): HistoryVisibility {
  return room?.historyVisibility === "from_join" ? "from_join" : "full";
}

/** One-line explanation of what a new member of this room reads (T002.01). */
export function historyRuleText(room: RoomLike & { historyVisibility?: string }): string {
  if (!room.public) {
    // T002.01: DMs, groups and private channels give a new member the full
    // history; a rejoin after removal starts a new floor (recorded interpretation).
    if (room.kind === "dm") return "Direct messages keep their full history for both people.";
    return "New members read the full history; a removed member who rejoins starts with new messages only.";
  }
  return historyVisibilityOf(room) === "from_join"
    ? "Members read messages from the point they join; every rejoin starts again from that point."
    : "Everyone in the company can read the full history; members also get its notifications.";
}

/**
 * Whether the change from `current` to `next` opens earlier history to
 * members who joined under from_join. T002.01 allows it to company admins only,
 * so clients ask for confirmation.
 */
export function visibilityChangeOpensHistory(current: HistoryVisibility, next: HistoryVisibility): boolean {
  return current === "from_join" && next === "full";
}

export interface LeavePlan {
  /** The leave request body. */
  body: { transferTo?: string };
  /** Set when the request cannot be sent yet. */
  blocked?: "choose_new_owner" | "no_other_member";
}

/**
 * T020.03: an owner leaves only after handing over to another active member
 * who is not a company viewer. Others leave directly.
 */
export function planLeave(
  me: { userId: string; role: string } | undefined,
  members: { userId: string; role: string; active?: boolean }[],
  transferTo = "",
): LeavePlan {
  if (!me || me.role !== "owner") return { body: {} };
  const candidates = ownerCandidates(me.userId, members);
  if (candidates.length === 0) return { body: {}, blocked: "no_other_member" };
  if (!transferTo || !candidates.some((m) => m.userId === transferTo)) {
    return { body: {}, blocked: "choose_new_owner" };
  }
  return { body: { transferTo } };
}

/** Members who may receive ownership: active, not the owner, not viewers. */
export function ownerCandidates<M extends { userId: string; role: string; active?: boolean }>(
  ownerId: string,
  members: M[],
): M[] {
  return members.filter((m) => m.userId !== ownerId && m.active !== false && m.role !== "viewer");
}

export interface RoomInvitation {
  id: string;
  conversationId: string;
  inviteeId: string;
  invitedBy: string;
  status: "pending" | "accepted" | "declined" | "revoked" | "expired";
  createdAt: string;
  expiresAt: string;
  respondedAt?: string;
  roomTitle?: string;
  roomKind?: string;
  inviterName?: string;
  inviteeName?: string;
}

export interface RoomBan {
  conversationId: string;
  userId: string;
  bannedBy: string;
  reason: string;
  createdAt: string;
  displayName?: string;
}

const TOKEN = /^cri_[0-9a-f]{64}$/;

/** A room invitation token, as the server issues it. */
export function isRoomInvitationToken(value: string): boolean {
  return TOKEN.test(value);
}

/**
 * The link an inviter shares. The token sits in the URL fragment, which
 * browsers never send to a server, so it stays out of request and proxy logs.
 */
export function roomInvitationLink(origin: string, companyId: string, token: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/#connect?company=${encodeURIComponent(companyId)}&roomInvite=${encodeURIComponent(token)}`;
}

/**
 * Reads a pasted token, a link or a location hash. Returns null for anything
 * that is not a room invitation; the company is present when the link names one.
 */
export function parseRoomInvitation(input: string): { token: string; companyId?: string } | null {
  const text = (input ?? "").trim();
  if (isRoomInvitationToken(text)) return { token: text };
  const hash = text.indexOf("#");
  if (hash < 0) return null;
  const [page, query = ""] = text.slice(hash + 1).replace(/^\/?/, "").split("?");
  if (page !== "connect") return null;
  const params = new URLSearchParams(query);
  const token = params.get("roomInvite") ?? "";
  if (!isRoomInvitationToken(token)) return null;
  const companyId = params.get("company") ?? undefined;
  return companyId ? { token, companyId } : { token };
}

/** Pending invitations, newest first, without expired or answered ones. */
export function pendingInvitations(rows: RoomInvitation[], now: Date = new Date()): RoomInvitation[] {
  return rows
    .filter((r) => r.status === "pending" && Date.parse(r.expiresAt) > now.getTime())
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? -1 : 1));
}

/** User-facing text for T020 error codes; undefined leaves the server message. */
export function membershipErrorText(code: string | undefined): string | undefined {
  switch (code) {
    case "room_banned":
      return "A moderator banned you from this channel.";
    case "owner_transfer_required":
      return "Choose a new owner before you leave.";
    case "invitation_unavailable":
      return "This invitation was already used, revoked or has expired.";
    case "already_member":
      return "This person is already a member.";
    default:
      return undefined;
  }
}

// The invitee's pending invitations, per company and user: shown as a badge
// and list without waiting for a request. Cleared on every scope reset
// (sign-out, company switch, revocation) through the shared registry.
const invitationCache = new Map<string, RoomInvitation[]>();

const cacheKey = (companyId: string, userId: string) => `${companyId}\u0000${userId}`;

export function rememberRoomInvitations(companyId: string, userId: string, rows: RoomInvitation[]): void {
  invitationCache.set(cacheKey(companyId, userId), rows.slice());
}

export function rememberedRoomInvitations(companyId: string, userId: string): RoomInvitation[] {
  return invitationCache.get(cacheKey(companyId, userId))?.slice() ?? [];
}

export function clearRoomInvitationCache(): void {
  invitationCache.clear();
}
