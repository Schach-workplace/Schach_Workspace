/** Unread summary batching and thread reply paging shared by web and native clients. */
import { mergeMessages, type HistoryMessage } from "./history";

/** Matches the server's per-request bound on `conversationIds`. */
export const ATTENTION_BATCH_SIZE = 100;

export interface AttentionSummary {
  conversationId: string;
  unread: number;
}
export interface AttentionResult<S extends AttentionSummary> {
  rows: S[];
  /** Room IDs whose batch the server answered; absent rows there are not visible. */
  answered: string[];
  error?: unknown;
}

export function attentionBatches(
  ids: readonly string[],
  size = ATTENTION_BATCH_SIZE,
): string[][] {
  const unique = [...new Set(ids.filter(Boolean))];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += size)
    batches.push(unique.slice(i, i + size));
  return batches;
}

/**
 * Request scoped summaries for every loaded room, one bounded batch at a time.
 * `get` receives the encoded `conversationIds` value. The first failure stops
 * the walk and is returned so callers keep earlier knowledge for the rest.
 */
export async function loadAttention<S extends AttentionSummary>(
  ids: readonly string[],
  get: (conversationIds: string) => Promise<{ conversations: S[] }>,
  cancelled: () => boolean = () => false,
): Promise<AttentionResult<S>> {
  const result: AttentionResult<S> = { rows: [], answered: [] };
  for (const batch of attentionBatches(ids)) {
    if (cancelled()) break;
    try {
      const page = await get(encodeURIComponent(batch.join(",")));
      const asked = new Set(batch);
      result.rows.push(
        ...page.conversations.filter((row) => asked.has(row.conversationId)),
      );
      result.answered.push(...batch);
    } catch (error) {
      result.error = error;
      break;
    }
  }
  return result;
}

/**
 * Next summary state for the loaded rooms. A missing key means "unknown", never
 * zero. Rooms whose batch failed or was not requested become unknown: no stale
 * count or preview is carried forward. A room the server answered without a
 * row has nothing unread visible to you (zero).
 */
export function applyAttention<S extends AttentionSummary>(
  loaded: readonly string[],
  result: AttentionResult<S>,
): Record<string, S> {
  const fresh = new Map(result.rows.map((row) => [row.conversationId, row]));
  const answered = new Set(result.answered);
  const next: Record<string, S> = {};
  for (const id of loaded)
    if (answered.has(id))
      next[id] = fresh.get(id) ?? ({ conversationId: id, unread: 0 } as S);
  return next;
}

/** The unread filter keeps rooms whose count has not loaded yet. */
export function includeInUnreadFilter(count: number | undefined) {
  return count === undefined || count > 0;
}

export interface ThreadPage<M> {
  root: M;
  messages: M[];
  reactions?: unknown[];
  /** Older-reply cursor; absent on servers that predate thread paging. */
  cursor?: string;
  hasMore?: boolean;
}
export interface ThreadView<M> {
  root: M;
  /** Replies, oldest first. */
  messages: M[];
  olderCursor: string;
  hasOlder: boolean;
}

export function threadPath(rootId: string, cursor = "") {
  return (
    "/messages/" +
    encodeURIComponent(rootId) +
    "/thread" +
    (cursor ? "?cursor=" + encodeURIComponent(cursor) : "")
  );
}

/**
 * View for a newest-replies page (open or refresh). Older replies already
 * loaded for the same root are kept with their cursor only when they are
 * contiguous with the fresh page: the loaded range must reach the fresh page's
 * oldest reply. Otherwise (more new replies than one page) they are dropped and
 * paging restarts from the fresh cursor, so no replies are skipped.
 */
export function threadFromPage<M extends HistoryMessage>(
  page: ThreadPage<M>,
  current?: ThreadView<M> | null,
): ThreadView<M> {
  const fresh = mergeMessages([], page.messages);
  const hasMore = page.hasMore === true && !!page.cursor;
  if (current && current.root.id === page.root.id && hasMore && fresh.length) {
    const boundary = fresh[0].sequence;
    const older = current.messages.filter((m) => m.sequence < boundary);
    const contiguous = current.messages.some((m) => m.sequence >= boundary);
    if (older.length && contiguous)
      return {
        root: page.root,
        messages: mergeMessages(older, fresh),
        olderCursor: current.olderCursor,
        hasOlder: current.hasOlder,
      };
  }
  return {
    root: page.root,
    messages: fresh,
    olderCursor: hasMore ? page.cursor! : "",
    hasOlder: hasMore,
  };
}

/**
 * True when an older-replies failure means the open thread is no longer
 * authorized as loaded (stale cursor, revoked room, removed root).
 */
export function olderRepliesRevoked(error: unknown) {
  const e = error as { status?: number; contextualSource?: boolean } | null;
  return !!e && (e.contextualSource === true || [403, 404, 409].includes(e.status ?? 0));
}

/** Prepend an older-replies page; a page for another root is ignored. */
export function withOlderReplies<M extends HistoryMessage>(
  view: ThreadView<M>,
  page: ThreadPage<M>,
): ThreadView<M> {
  if (page.root.id !== view.root.id) return view;
  const hasMore = page.hasMore === true && !!page.cursor;
  return {
    root: page.root,
    messages: mergeMessages(view.messages, page.messages),
    olderCursor: hasMore ? page.cursor! : "",
    hasOlder: hasMore,
  };
}
