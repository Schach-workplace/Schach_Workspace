// M7-T01.1: what this person may do in one chat. The server decides and checks every request again; this
// only says which buttons to show and why nobody can write here.
import type { RoomPermissions } from "../../../../../shared/communication/spaces";
import type { Conversation } from "../../shell/workspaceTypes";

/** One person of a chat, as the server sends it. */
export interface ConversationMember {
  displayName?: string;
  userId: string;
  role: string;
  epoch: number;
  active?: boolean;
  historyFromSequence?: number;
  readSequence?: number;
}

export type ReadOnlyReason = "archived" | "blocked" | "announcement" | "viewer";

/** The one line in the place of the message box. */
export const readOnlyText: Record<ReadOnlyReason, string> = {
  archived: "This conversation is archived. Reopen it in details to send messages.",
  blocked: "Messaging and calls are unavailable in this conversation.",
  announcement: "This is an announcement channel. Only its owner and moderators post here.",
  viewer: "You have read-only access.",
};

/** Every right that the server sends with a chat (G-CHAT-A05). */
const FLAGS = [
  "post",
  "react",
  "removeOwn",
  "call",
  "manage",
  "editDetails",
  "setPostingPolicy",
  "join",
  "leave",
  "invite",
  "ban",
  "joined",
  "setHistoryVisibility",
  "setHistoryFromJoin",
  "setHistoryFull",
] as const;
export type ConversationFlag = (typeof FLAGS)[number];
export type ConversationFlags = Record<ConversationFlag, boolean>;

/** The rights as clear yes or no. A right that the server did not send counts as no. */
export function conversationFlags(permissions: Partial<RoomPermissions> | null | undefined): ConversationFlags {
  const sent = (permissions ?? {}) as Partial<Record<ConversationFlag, unknown>>;
  return Object.fromEntries(FLAGS.map((flag) => [flag, sent[flag] === true])) as ConversationFlags;
}

function whyReadOnly(
  conversation: Conversation,
  memberRole: string | undefined,
  companyRole: string | undefined,
): ReadOnlyReason | null {
  if (conversation.archived) return "archived";
  if (conversation.postingBlocked) return "blocked";
  // T019: in an announcement channel the server lets only owners and
  // moderators post (messages, media, reactions, responses and calls).
  if (conversation.postingPolicy === "announcement" && conversation.permissions?.post === false) return "announcement";
  return companyRole === "viewer" || memberRole === "viewer" ? "viewer" : null;
}

export interface RightsInput {
  /** Null while the access is being checked: nothing is allowed then. */
  conversation: Conversation | null;
  /** The own row in the list of members. */
  mine: ConversationMember | undefined;
  companyRole: string | undefined;
  foreground: boolean;
  /** The server can forward messages at all. */
  forwarding: boolean;
}

export function conversationRights({ conversation, mine, companyRole, foreground, forwarding }: RightsInput) {
  const reason = conversation ? whyReadOnly(conversation, mine?.role, companyRole) : null;
  const readOnly = !conversation || reason !== null;
  return {
    readOnly,
    /** Null: writing is possible, or the chat is not loaded yet. */
    reason,
    /** T022.03: a forum channel lists its first messages as topics. */
    forum: conversation?.kind === "channel" && conversation.layout === "forum",
    /** The rules of this chat allow forwarding out of it. */
    forwardable:
      forwarding &&
      !!conversation &&
      (conversation.forwarding === "selected" ||
        (conversation.public && conversation.historyVisibility !== "from_join")),
    canExport: foreground && !readOnly && mine?.role === "owner" && conversation?.forwarding === "selected",
    canMentionAll: ["owner", "moderator"].includes(mine?.role ?? ""),
    flags: conversationFlags(conversation?.permissions),
  };
}
