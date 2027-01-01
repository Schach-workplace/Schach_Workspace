/** Opaque cursor transport; stream event sequences are never message sequences. */
import type { MessageDocument, MessageImage, MessageRecording } from "./media";

export interface HistoryMessage {
  id: string;
  sequence: number;
  revision: number;
  body: string;
  removed: boolean;
  replyToId?: string;
  mediaIds?: string[];
  images?: MessageImage[];
  recordings?: MessageRecording[];
  documents?: MessageDocument[];
  mentionIds?: string[];
  mentionAll?: boolean;
}
interface Page<M> {
  messages: M[];
  cursor: string;
  eventsCursor?: string;
  hasMore: boolean;
}

export function scrollingTowardOlderMessages(previous: number, current: number) {
  return current < previous && current <= 120;
}
interface Event {
  kind: string;
  messageId: string;
}
interface Events<M = HistoryMessage> {
  events: Event[];
  cursor: string;
  hasMore: boolean;
  /** T016: current authorized rows of the messages this page changed (servers with ?include=messages). */
  messages?: M[];
}
/** Message events whose source row a replay page resolves. */
const SOURCE_KINDS = [
  "message_created",
  "message_edited",
  "message_removed",
  "content_expired",
];
/**
 * T016.04: 409 refetch_required reasons that only invalidate the replay
 * position (expiry, unknown gap, too far behind, a signature or key mismatch).
 * The request carrying them was already authorized, so a fresh snapshot is
 * safe and drafts stay. The engine answers them itself with a snapshot of the
 * newest page and a reset; callers that still see one re-snapshot without
 * clearing drafts. Any other refetch_required (another user, company or
 * session, a room or access epoch, a room policy change, or an older server
 * without a reason) is an authorization boundary: clear, then snapshot.
 */
export const POSITION_SNAPSHOT_REASONS: readonly string[] = [
  "cursor_invalid",
  "cursor_expired",
  "history_gap",
  "replay_window_exceeded",
  "cursor_missing",
];
interface ReplayErrorShape {
  status?: number;
  code?: string;
  reason?: string;
}
/** A definitive "snapshot required" answer (409 refetch_required). */
export function isSnapshotRequired(e: unknown): boolean {
  const x = e as ReplayErrorShape | null;
  return !!x && x.status === 409 && x.code === "refetch_required";
}
/** Snapshot required only because of the replay position, not authorization. */
export function isPositionSnapshot(e: unknown): boolean {
  return (
    isSnapshotRequired(e) &&
    POSITION_SNAPSHOT_REASONS.includes((e as ReplayErrorShape).reason ?? "")
  );
}
/**
 * How a caller recovers from a failed history read: "snapshot" (reload the
 * room, keep drafts), "boundary" (clear the room's drafts and private views,
 * then reload), or null (not a replay rejection).
 */
export function replayRecovery(e: unknown): "snapshot" | "boundary" | null {
  if (isPositionSnapshot(e)) return "snapshot";
  return isSnapshotRequired(e) ? "boundary" : null;
}
/**
 * T016.03: the applied checkpoint of a conversation: the canonical window the
 * client merged and the cursors that resume it. Kept only in process memory,
 * scoped by server, company, user and room, and cleared with drafts (logout,
 * company switch, access boundary).
 */
export interface HistoryCheckpoint<M extends HistoryMessage = HistoryMessage> {
  messages: M[];
  eventsCursor: string;
  olderCursor: string;
  hasMore: boolean;
}
/** Checkpoints above this many rows are not kept (memory bound). */
export const MAX_CHECKPOINT_MESSAGES = 1000;
export interface HistoryOptions {
  /** Ask the server to resolve changed messages with each replay page. */
  resolveSources?: boolean;
}
export class MissingSourceError extends Error {
  readonly contextualSource = true;
}
/** A missing message is contextual only after a fresh conversation read succeeds. */
export async function authorizedSource<T>(
  get: (path: string) => Promise<T>,
  path: string,
  metadata = "",
): Promise<T> {
  try {
    return await get(path);
  } catch (e) {
    if ((e as { status?: number }).status !== 404) throw e;
    await get(metadata);
    throw new MissingSourceError("Message is no longer available.");
  }
}
/**
 * T016.02: merge by ID and revision. Between live rows the higher revision
 * wins (an equal one refreshes the projection); between tombstones the higher
 * revision wins. A tombstone (removal or expiry, terminal on the server)
 * always beats a live row, whatever either revision, in both directions, so
 * merging is idempotent and the result does not depend on page order.
 */
export function supersedes<M extends HistoryMessage>(prior: M, next: M) {
  if (prior.removed) return next.removed && next.revision >= prior.revision;
  return next.removed || next.revision >= prior.revision;
}
export function mergeMessages<M extends HistoryMessage>(
  old: M[],
  next: M[],
): M[] {
  const rows = new Map(old.map((m) => [m.id, m]));
  for (const m of next) {
    const prior = rows.get(m.id);
    if (!prior || supersedes(prior, m)) rows.set(m.id, m);
  }
  return [...rows.values()].sort((a, b) => a.sequence - b.sequence);
}
/** A removed row: no content, never a reply source. */
function tombstone<M extends HistoryMessage>(m: M, bump = 0): M {
  return {
    ...m,
    revision: m.revision + bump,
    removed: true,
    body: "",
    replyToId: "",
    mediaIds: [],
    images: [],
    recordings: [],
    documents: [],
    mentionIds: [],
    mentionAll: false,
  };
}
export class ConversationHistory<M extends HistoryMessage = HistoryMessage> {
  messages: M[] = [];
  olderCursor = "";
  eventsCursor = "";
  hasMore = false;
  private alive = true;
  private lane: Promise<unknown> = Promise.resolve();
  private syncing: Promise<void> | null = null;
  private loadingOlder: Promise<void> | null = null;
  constructor(
    private get: <T = any>(path: string) => Promise<T>,
    private changed: (ids: string[], created?: ReadonlySet<string>) => void,
    private options: HistoryOptions = {},
  ) {}
  private run(action: () => Promise<void>) {
    const p = this.lane
      .catch(() => {})
      .then(async () => {
        if (this.alive) await action();
      });
    this.lane = p;
    return p;
  }
  private publish(
    next: M[],
    ids: string[] = [],
    created?: ReadonlySet<string>,
  ) {
    if (!this.alive) return;
    this.messages = next;
    this.changed(ids, created);
  }
  dispose() {
    this.alive = false;
    this.messages = [];
    this.eventsCursor = "";
    this.olderCursor = "";
  }
  merge(next: M[]) {
    return this.run(async () =>
      this.publish(mergeMessages(this.messages, next)),
    );
  }
  bootstrap() {
    return this.run(async () => {
      let head = await this.get<Page<M>>("/messages");
      let cursor = head.eventsCursor ?? "";
      // Older servers have no snapshot cursor. Establish their event position
      // first and refetch the message page so intervening writes still sync.
      if (!cursor) {
        let page: Events;
        do {
          if (!this.alive) return;
          page = await this.get<Events>(
            "/sync" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
          );
          cursor = page.cursor;
        } while (page.hasMore);
        if (!this.alive) return;
        head = await this.get<Page<M>>("/messages");
      }
      if (!this.alive) return;
      this.olderCursor = head.cursor;
      this.hasMore = head.hasMore;
      this.eventsCursor = cursor;
      this.publish(head.messages);
      await this.drain();
    });
  }
  /** The applied checkpoint, or null when there is none worth keeping. */
  checkpoint(): HistoryCheckpoint<M> | null {
    if (
      !this.alive ||
      !this.eventsCursor ||
      this.messages.length > MAX_CHECKPOINT_MESSAGES
    )
      return null;
    return {
      messages: this.messages,
      eventsCursor: this.eventsCursor,
      olderCursor: this.olderCursor,
      hasMore: this.hasMore,
    };
  }
  /**
   * Resume from an applied checkpoint: show it, then replay from its cursor.
   * The server re-authorizes and re-validates the cursor; a position-only
   * rejection becomes a snapshot here, any other rejection reaches the caller.
   */
  resume(checkpoint: HistoryCheckpoint<M>) {
    return this.run(async () => {
      if (!checkpoint.eventsCursor) return;
      this.olderCursor = checkpoint.olderCursor;
      this.hasMore = checkpoint.hasMore;
      this.eventsCursor = checkpoint.eventsCursor;
      this.publish(mergeMessages([], checkpoint.messages));
      await this.drain();
    });
  }
  /**
   * T016.04: snapshot and reset. Replace the window with the newest
   * authorized page and its cursors; report every row that changed or left.
   */
  private async snapshot() {
    const head = await this.get<Page<M>>("/messages");
    if (!this.alive) return;
    const fresh = new Map(head.messages.map((m) => [m.id, m]));
    const ids = [
      ...this.messages
        .filter((old) => {
          const m = fresh.get(old.id);
          return !m || m.revision !== old.revision || m.removed !== old.removed;
        })
        .map((m) => m.id),
      ...head.messages
        .filter((m) => !this.messages.some((old) => old.id === m.id))
        .map((m) => m.id),
    ];
    this.olderCursor = head.cursor;
    this.hasMore = head.hasMore;
    this.eventsCursor = head.eventsCursor ?? "";
    this.publish(mergeMessages([], head.messages), ids);
  }
  sync() {
    if (this.syncing) return this.syncing;
    const p = this.run(() => this.drain());
    this.syncing = p;
    void p
      .finally(() => {
        if (this.syncing === p) this.syncing = null;
      })
      .catch(() => {});
    return p;
  }
  private async drain() {
    if (!this.eventsCursor) return;
    let page: Events<M>;
    let snapshots = 0;
    do {
      try {
        page = await this.get<Events<M>>(
          "/sync?cursor=" +
            encodeURIComponent(this.eventsCursor) +
            (this.options.resolveSources ? "&include=messages" : ""),
        );
      } catch (e) {
        // Expired or gapped position: never a partial page. Load the newest
        // authorized snapshot once and continue from its cursor.
        if (!isPositionSnapshot(e) || snapshots++ > 0) throw e;
        await this.snapshot();
        if (!this.alive || !this.eventsCursor) return;
        page = { events: [], cursor: this.eventsCursor, hasMore: true };
        continue;
      }
      if (!this.alive) return;
      const changes = new Map<string, string>();
      let reconcile = false;
      for (const e of page.events) {
        if (e.messageId && SOURCE_KINDS.includes(e.kind)) {
          const prior = changes.get(e.messageId);
          if (
            !["message_removed", "content_expired"].includes(prior ?? "") &&
            !(prior === "message_edited" && e.kind === "message_created")
          )
            changes.set(e.messageId, e.kind);
        } else if (
          ![
            "read",
            "message_read",
            "reaction_changed",
            "message_saved",
            "message_pinned",
            "work_linked",
            "acknowledgement_requested",
            "acknowledgement_recorded",
            "poll_created",
            "poll_voted",
            "event_created",
            "event_rsvp",
            "decision_created",
            "call_started",
            "call_ended",
          ].includes(e.kind)
        )
          reconcile = true;
      }
      const ids = [...changes.keys()];
      // Preserve every changed ID for existing consumers; supply creation
      // metadata so native source guards can distinguish a delayed creation
      // from a material edit/removal, then compare freshly fetched revisions.
      const created = new Set(
        [...changes]
          .filter(([, kind]) => kind === "message_created")
          .map(([id]) => id),
      );
      if (ids.length) this.publish(this.messages, ids, created);
      const removed = new Set(
        [...changes]
          .filter(
            ([, kind]) =>
              kind === "message_removed" || kind === "content_expired",
          )
          .map(([id]) => id),
      );
      if (removed.size)
        this.publish(
          this.messages.map((m) =>
            removed.has(m.id)
              ? tombstone(
                  m,
                  !m.removed && changes.get(m.id) === "message_removed" ? 1 : 0,
                )
              : m,
          ),
          [...removed],
        );
      const roots: M[] = [];
      // T016.01: a current server resolves every changed source in the page
      // itself (one batch); older servers need one thread read per message.
      const resolved = Array.isArray(page.messages)
        ? new Map(page.messages.map((m) => [m.id, m]))
        : null;
      if (resolved)
        for (const id of changes.keys()) {
          const source = resolved.get(id);
          if (source) roots.push(source);
          else if (!removed.has(id)) {
            // Changed but not visible to this caller any more.
            this.publish(
              this.messages.map((m) => (m.id === id ? tombstone(m) : m)),
              [id],
            );
            reconcile = true;
          }
        }
      // A reaction changes no words, so nobody is told about a new source. The
      // server sends the row along. A message that is not loaded stays away.
      for (const e of page.events) {
        const row = e.kind === "reaction_changed" ? resolved?.get(e.messageId) : undefined;
        if (row && !changes.has(row.id) && this.messages.some((m) => m.id === row.id)) roots.push(row);
      }
      for (const id of resolved ? [] : changes.keys()) {
        if (removed.has(id)) continue;
        try {
          const path = "/messages/" + encodeURIComponent(id) + "/thread";
          const result = await authorizedSource<{ root: M; messages: M[] }>(
            this.get,
            path,
          );
          if (!this.alive) return;
          roots.push(result.root, ...result.messages);
        } catch (e) {
          if (!(e instanceof MissingSourceError)) throw e;
          if (!this.alive) return;
          this.publish(
            this.messages.map((m) => (m.id === id ? tombstone(m) : m)),
            [id],
          );
          reconcile = true;
        }
      }
      if (reconcile) await this.reconcileNow();
      if (!this.alive) return;
      this.publish(mergeMessages(this.messages, roots), ids, created);
      this.eventsCursor = page.cursor;
    } while (page.hasMore);
  }
  older() {
    if (this.loadingOlder) return this.loadingOlder;
    const p = this.run(async () => {
      if (!this.hasMore) return;
      const read = () =>
        this.get<Page<M>>(
          "/messages?cursor=" + encodeURIComponent(this.olderCursor),
        );
      let page: Page<M>;
      try {
        page = await read();
      } catch (e) {
        // An expired older-page cursor: re-read the loaded range under the
        // current authorization for a fresh cursor, then continue once.
        if (!isPositionSnapshot(e)) throw e;
        await this.reconcileNow();
        if (!this.alive || !this.hasMore) return;
        page = await read();
      }
      if (!this.alive) return;
      this.olderCursor = page.cursor;
      this.hasMore = page.hasMore;
      this.publish(mergeMessages(this.messages, page.messages));
    });
    this.loadingOlder = p;
    void p
      .finally(() => {
        if (this.loadingOlder === p) this.loadingOlder = null;
      })
      .catch(() => {});
    return p;
  }
  reconcileLoadedRange(oldest?: number) {
    return this.run(() => this.reconcileNow(oldest));
  }
  private async reconcileNow(bound?: number) {
    const oldest = bound ?? this.messages[0]?.sequence ?? Infinity;
    let cursor = "";
    const rows: M[] = [];
    let page: Page<M>;
    do {
      page = await this.get<Page<M>>(
        "/messages" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
      );
      if (!this.alive) return;
      rows.push(...page.messages);
      cursor = page.cursor;
    } while (page.hasMore && (page.messages[0]?.sequence ?? 0) > oldest);
    if (!this.alive) return;
    this.olderCursor = cursor;
    this.hasMore = page.hasMore;
    const byId = new Map(rows.map((message) => [message.id, message]));
    const ids = this.messages
      .filter((old) => {
        const fresh = byId.get(old.id);
        return (
          !fresh ||
          fresh.revision !== old.revision ||
          fresh.removed !== old.removed
        );
      })
      .map((m) => m.id);
    this.publish(mergeMessages([], rows), ids);
  }
}
