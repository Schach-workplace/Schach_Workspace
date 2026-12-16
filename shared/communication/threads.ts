/**
 * Connect 2.0 T022: thread summaries, thread follow, forum topics and message
 * jumps, shared by web and native clients. The server decides every right;
 * these helpers only shape requests and reflect its answers. All fields are
 * optional on the wire so an older server (no summary) degrades to the
 * previous thread view.
 */

export type ThreadFollowState = "following" | "participating" | "unfollowed" | "none";

export interface ThreadSummary {
  rootId: string;
  replyCount: number;
  lastReplySequence: number;
  lastReplyAt?: string;
  participantIds: string[];
  following: boolean;
  followState: ThreadFollowState;
  /** Replies by others after the reader's positions; 0 unless following. */
  unread: number;
  readSequence: number;
  tags: string[];
  resolved: boolean;
  resolvedAt?: string;
  resolvedBy?: string;
  revision: number;
  forum: boolean;
  canFollow: boolean;
  canEdit: boolean;
}

export interface ThreadListRow<M> extends ThreadSummary {
  root: M;
}

export interface ThreadListPage<M> {
  threads: ThreadListRow<M>[];
  cursor?: string;
  hasMore?: boolean;
  /**
   * False while the server is still preparing threads written before the
   * thread feature (older threads may be missing from the list for now).
   * An older server sends nothing, which counts as complete.
   */
  complete?: boolean;
}

export interface ThreadFilter {
  following: boolean;
  tag: string;
  /** "" for any, "true" resolved only, "false" open only. */
  resolved: "" | "true" | "false";
}

export const DEFAULT_THREAD_FILTER: ThreadFilter = { following: false, tag: "", resolved: "" };

/** Server limits (backend/platform/communication_threads.go). */
export const MAX_FORUM_TAGS = 20;
export const MAX_TOPIC_TAGS = 5;
export const MAX_FORUM_TAG_LENGTH = 24;
export const THREAD_UNREAD_CAP = 999;

const FOLLOW_STATES: readonly string[] = ["following", "participating", "unfollowed", "none"];

function num(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** A summary from the server, or null when absent or malformed (older server). */
export function parseThreadSummary(raw: unknown): ThreadSummary | null {
  const v = raw as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || typeof v.rootId !== "string" || !v.rootId) return null;
  const followState = FOLLOW_STATES.includes(v.followState as string)
    ? (v.followState as ThreadFollowState)
    : "none";
  return {
    rootId: v.rootId,
    replyCount: num(v.replyCount),
    lastReplySequence: num(v.lastReplySequence),
    ...(typeof v.lastReplyAt === "string" && v.lastReplyAt ? { lastReplyAt: v.lastReplyAt } : {}),
    participantIds: strings(v.participantIds),
    following: v.following === true,
    followState,
    unread: v.following === true ? num(v.unread) : 0,
    readSequence: num(v.readSequence),
    tags: strings(v.tags),
    resolved: v.resolved === true,
    ...(typeof v.resolvedAt === "string" && v.resolvedAt ? { resolvedAt: v.resolvedAt } : {}),
    ...(typeof v.resolvedBy === "string" && v.resolvedBy ? { resolvedBy: v.resolvedBy } : {}),
    revision: Math.max(1, num(v.revision)),
    forum: v.forum === true,
    canFollow: v.canFollow === true,
    canEdit: v.canEdit === true,
  };
}

/** Rows of a thread-list page whose summary and root are well formed. */
export function parseThreadList<M extends { id: string }>(raw: unknown): ThreadListPage<M> {
  const v = raw as { threads?: unknown; cursor?: unknown; hasMore?: unknown; complete?: unknown } | null;
  const rows: ThreadListRow<M>[] = [];
  for (const row of Array.isArray(v?.threads) ? v!.threads : []) {
    const summary = parseThreadSummary(row);
    const root = (row as { root?: M } | null)?.root;
    if (summary && root && typeof root === "object" && root.id === summary.rootId)
      rows.push({ ...summary, root });
  }
  const cursor = typeof v?.cursor === "string" ? v.cursor : "";
  return { threads: rows, cursor, hasMore: v?.hasMore === true && !!cursor, complete: v?.complete !== false };
}

/** After a 409: the topic changed elsewhere and now shows its latest state. */
export const THREAD_CHANGED_TEXT =
  "Someone else changed this topic. It now shows the latest version; try again if needed.";

export const THREAD_LIST_INCOMPLETE_TEXT =
  "Older threads are still being prepared, so some may be missing from this list for now.";

/** Path (below the conversation) of a thread-list page. */
export function threadListPath(filter: ThreadFilter = DEFAULT_THREAD_FILTER, cursor = "") {
  const query = new URLSearchParams();
  if (filter.following) query.set("filter", "following");
  if (filter.tag) query.set("tag", filter.tag);
  if (filter.resolved) query.set("resolved", filter.resolved);
  if (cursor) query.set("cursor", cursor);
  const text = query.toString();
  return "/threads" + (text ? "?" + text : "");
}

/** Append a later page; a root already listed keeps its first position. */
export function appendThreadPage<M>(rows: ThreadListRow<M>[], page: ThreadListPage<M>): ThreadListRow<M>[] {
  const seen = new Set(rows.map((r) => r.rootId));
  return [...rows, ...page.threads.filter((r) => !seen.has(r.rootId))];
}

/** Paths of the thread actions (below the conversation). */
export function threadActionPath(rootId: string, action: "follow" | "read" | "" = "") {
  return "/messages/" + encodeURIComponent(rootId) + "/thread" + (action ? "/" + action : "");
}

export function messageAnchorPath(messageId: string) {
  return "/messages/" + encodeURIComponent(messageId) + "/anchor";
}

/** Accessible text and pressed state of the follow toggle. */
export function followControl(summary: ThreadSummary | null) {
  if (!summary || !summary.canFollow) return null;
  return summary.following
    ? { label: "Unfollow thread", pressed: true, next: false }
    : { label: "Follow thread", pressed: false, next: true };
}

/** "3 unread replies"; "" for none; capped like the server. */
export function threadUnreadLabel(count: number) {
  if (!count || count < 1) return "";
  if (count >= THREAD_UNREAD_CAP) return `${THREAD_UNREAD_CAP}+ unread replies`;
  return count === 1 ? "1 unread reply" : `${count} unread replies`;
}

export function replyCountLabel(count: number) {
  return count === 1 ? "1 reply" : `${count} replies`;
}

/** Plain-language follow state for screen readers and the list. */
export function followStateLabel(summary: ThreadSummary) {
  switch (summary.followState) {
    case "following":
      return "Following";
    case "participating":
      return summary.following ? "Following (you take part)" : "";
    case "unfollowed":
      return "Not following";
  }
  return "";
}

/**
 * The read position to send after viewing replies, or 0 when nothing new was
 * seen. Only replies the reader actually has loaded count.
 */
export function threadReadTarget(
  summary: ThreadSummary | null,
  replies: readonly { sequence: number }[],
  sent = 0,
) {
  if (!summary) return 0;
  const newest = replies.reduce((top, m) => Math.max(top, m.sequence), 0);
  return newest > Math.max(summary.readSequence, sent) ? newest : 0;
}

/** Tags a forum channel offers, normalized like the server (or an error). */
export function normalizeForumTags(
  input: readonly string[],
  limit = MAX_FORUM_TAGS,
): { tags: string[]; error: string } {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    const tag = raw.trim();
    if (!tag) continue;
    if ([...tag].length > MAX_FORUM_TAG_LENGTH || /[\r\n\t]/.test(tag))
      return { tags: [], error: `Tags need 1–${MAX_FORUM_TAG_LENGTH} characters.` };
    const key = tag.toLowerCase();
    if (seen.has(key)) return { tags: [], error: "Tags must be unique." };
    seen.add(key);
    tags.push(tag);
  }
  if (tags.length > limit) return { tags: [], error: `Use at most ${limit} tags.` };
  return { tags, error: "" };
}

/** Comma-separated tag text (settings field) to a tag list. */
export function parseTagText(text: string) {
  return normalizeForumTags(text.split(","));
}

/** Toggle one tag of a topic, keeping the forum's order and the topic limit. */
export function toggleTopicTag(current: readonly string[], tag: string, offered: readonly string[]) {
  const set = new Set(current);
  if (set.has(tag)) set.delete(tag);
  else if (set.size < MAX_TOPIC_TAGS && offered.includes(tag)) set.add(tag);
  return offered.filter((t) => set.has(t));
}

// --- T022.04: message jump and scroll anchors --------------------------------

export interface MessageAnchor {
  messageId: string;
  conversationId: string;
  sequence: number;
  removed: boolean;
  /** The visible parent the message replies to ("" when none). */
  replyToId: string;
}

export function parseMessageAnchor(raw: unknown): MessageAnchor | null {
  const v = (raw as { anchor?: Record<string, unknown> } | null)?.anchor;
  if (!v || typeof v.messageId !== "string" || typeof v.sequence !== "number" || v.sequence < 1) return null;
  return {
    messageId: v.messageId,
    conversationId: typeof v.conversationId === "string" ? v.conversationId : "",
    sequence: v.sequence,
    removed: v.removed === true,
    replyToId: typeof v.replyToId === "string" ? v.replyToId : "",
  };
}

/** Older pages a jump may load before it reports the target unavailable. */
export const JUMP_MAX_PAGES = 50;

export const MESSAGE_UNAVAILABLE_TEXT =
  "This message is not available. It may have been removed from your view or be outside the history you can see.";

export const THREAD_CLOSED_TEXT =
  "This thread is closed because its first message was removed. Replies stay in the conversation.";

export const THREAD_UNAVAILABLE_TEXT =
  "This thread is not available to you. It may be outside the history you can see.";

/**
 * Why an open thread closed: "removed" when its first message was removed
 * (the reader can still see where it was), "unavailable" when the reader
 * lost it (history floor, access) or the server gave no answer.
 */
export type ThreadClosedKind = "removed" | "unavailable";

/** The closed kind from the root's anchor (null when the anchor is 404). */
export function threadClosedKind(rootAnchor: MessageAnchor | null): ThreadClosedKind {
  return rootAnchor?.removed ? "removed" : "unavailable";
}

export function threadClosedText(kind: ThreadClosedKind) {
  return kind === "removed" ? THREAD_CLOSED_TEXT : THREAD_UNAVAILABLE_TEXT;
}

export type JumpStep = "land" | "load-older" | "unavailable";

/**
 * Next step of a jump to anchor, given the loaded timeline (oldest first).
 * Lands only on the exact message; loads older pages while the target is
 * older than everything loaded; otherwise the target is not available (it
 * left the reader's window or the jump budget ran out).
 */
export function jumpStep(
  anchor: MessageAnchor | null,
  loaded: readonly { id: string; sequence: number }[],
  hasOlder: boolean,
  pagesLoaded: number,
  maxPages = JUMP_MAX_PAGES,
): JumpStep {
  if (!anchor) return "unavailable";
  if (loaded.some((m) => m.id === anchor.messageId)) return "land";
  const oldest = loaded.length ? loaded[0].sequence : Infinity;
  if (anchor.sequence >= oldest) return "unavailable";
  return hasOlder && pagesLoaded < maxPages ? "load-older" : "unavailable";
}
