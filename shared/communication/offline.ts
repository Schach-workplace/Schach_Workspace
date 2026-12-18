// Connect 2.0 T024: durable drafts and the offline send queue.
//
// One store per process holds the queued sends of the signed-in server,
// company and user, and mirrors the opted-in chat drafts and the queue into the
// device vault (offlineVault.ts) when the tenant policy allows it ("device");
// otherwise ("memory", an older server, or no usable vault) everything stays in
// process memory, as before T024.
//
// Exactly once. A queued send is frozen with its client message ID when it is
// queued, and that ID never changes: the item is written to the vault before
// any request, the attempt counter is written before each request, and the
// item is removed only after the server's answer. A crash at any step either
// sends nothing (not yet persisted) or resends the same ID, which the server
// deduplicates (same sender, room and client ID with the same payload hash
// return the stored message; see backend/platform/messages.go).
//
// Scope. Records are named per server, company and user and repeat that scope
// inside the sealed payload; a read for another scope finds nothing. Every
// scope reset (logout, company switch, denial, access-basis change) clears the
// memory and wipes the vault (key first). Room boundaries that clear a room's
// drafts (T016) also purge that room's queued sends, with a notice.
import {
  clearConversationDrafts,
  durableDraftEntries,
  markDraftDurable,
  readDraft,
  subscribeDraft,
  subscribeDraftClears,
  writeDraft,
  type DraftClear,
  type DraftScope,
  type SendInput,
} from "./drafts";
import { messagePlainText } from "./richText";
import { parseMessageCapabilities, type MessageCapabilities } from "./messageCapabilities";
import { offlineRecordName, type OfflineVault } from "./offlineVault";
import type { ScopeResetReason } from "./scopeReset";

export const OFFLINE_SCHEMA_VERSION = 1;
/** A queued send is delivered automatically only within this window. */
export const OFFLINE_SEND_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Nothing stays on the device longer than this (drafts, failed sends). */
export const OFFLINE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const OFFLINE_MAX_QUEUED = 50;
export const OFFLINE_MAX_QUEUED_PER_ROOM = 20;
export const OFFLINE_MAX_DRAFTS = 20;
/** Typing is mirrored to the vault after this pause. */
export const OFFLINE_DRAFT_DELAY_MS = 500;
/** How often a runner retries while something is queued. */
export const OFFLINE_RETRY_INTERVAL_MS = 30_000;

/** Tenant policy from GET connect/v2/capabilities `offlineStorage`. */
export type OfflinePolicy = "device" | "memory";

export interface OfflineNamespace {
  serverOrigin: string;
  companyId: string;
  userId: string;
}

export type QueuedState = "queued" | "sending" | "failed";
export type OfflineFailure =
  | "not_allowed"
  | "invalid"
  | "conflict"
  | "source_missing"
  | "format_unsupported"
  | "expired";

export interface QueuedSend extends OfflineNamespace {
  /** The frozen client message ID (the server's idempotency key). */
  id: string;
  conversationId: string;
  /** "" for the room composer, the root message for a thread composer. */
  threadRootId: string;
  /** The exact request body, frozen; the retry hash depends on it. */
  payload: Readonly<SendInput>;
  createdAt: number;
  order: number;
  state: QueuedState;
  /** Requests that may have reached the server (written before each one). */
  attempts: number;
  /** The member epoch the message was written under, when known. */
  memberEpoch?: number;
  failure?: OfflineFailure;
  failureMessage?: string;
  nextAttemptAt?: number;
  /**
   * The latest attempt got a definite answer from the server (a refusal), so
   * only the attempts before it have an unknown outcome.
   */
  answered?: boolean;
}

export type OfflineNoticeReason = "access_lost" | "scope_reset" | "expired";
/** Explains removed sends. Counts and room IDs only, never message text. */
export interface OfflineNotice {
  id: number;
  reason: OfflineNoticeReason;
  count: number;
  conversationId?: string;
}

/** A fresh authorized room read, done before a room's queue is flushed. */
export interface RoomCheck {
  access: "ok" | "gone";
  canPost?: boolean;
  memberEpoch?: number;
}

export interface FlushDeps {
  /** POSTs item.payload to the item's room; throws errors with `status`. */
  send(item: QueuedSend): Promise<unknown>;
  /** Reads the room as the user now (GET /conversations/{id}). */
  checkRoom(conversationId: string): Promise<RoomCheck>;
  /** The formats the server negotiated now, or null when not known yet. */
  formats?(): readonly string[] | null;
  /**
   * The scope these requests are bound to (their company paths). A flush for
   * another scope than the active one sends nothing.
   */
  scope?: OfflineNamespace;
}

export interface FlushResult {
  delivered: string[];
  failed: string[];
  purged: number;
  /** The connection (or the server) was unavailable; try again later. */
  offline: boolean;
}

export type SendErrorKind = "transient" | "session" | "access" | "conflict" | "invalid";

/** How a failed request is handled: keep, stop, recheck the room, or fail. */
export function classifySendError(e: unknown): SendErrorKind {
  const status = (e as { status?: unknown } | null)?.status;
  if (typeof status !== "number" || status === 0 || status === 408 || status === 425 || status === 429 || status >= 500)
    return "transient";
  if (status === 401) return "session";
  if (status === 403 || status === 404 || status === 410) return "access";
  if (status === 409) return "conflict";
  return "invalid";
}

interface RoomMeta {
  conversation?: {
    archived?: boolean;
    postingBlocked?: boolean;
    permissions?: { post?: boolean };
  } | null;
  members?: { userId: string; role?: string; epoch?: number; active?: boolean }[];
  permissions?: { post?: boolean } | null;
}

/**
 * The server's current answer for a room (GET /conversations/{id}): may this
 * user still post (T019 room permissions, including the announcement policy,
 * archive, a blocked DM and the member role), and under which member epoch.
 */
export function roomCheckFromMeta(meta: RoomMeta, userId: string, companyViewer = false): RoomCheck {
  const conversation = meta.conversation ?? {};
  const me = meta.members?.find((m) => m.userId === userId);
  const permissions = meta.permissions ?? conversation.permissions;
  const canPost =
    !companyViewer &&
    !conversation.archived &&
    !conversation.postingBlocked &&
    me?.role !== "viewer" &&
    permissions?.post !== false;
  return {
    access: "ok",
    canPost,
    ...(me && me.active !== false && Number.isSafeInteger(me.epoch) && me.epoch! > 0 ? { memberEpoch: me.epoch } : {}),
  };
}

const FAILURE_TEXT: Record<OfflineFailure, string> = {
  not_allowed: "You can no longer post in this conversation.",
  invalid: "The server did not accept this message.",
  conflict: "This message conflicts with an earlier send. Copy it and send it again.",
  source_missing: "The message you replied to is no longer available.",
  format_unsupported: "The server no longer supports this formatting. The plain text is kept.",
  expired: "Not sent within 24 hours.",
};

export function noticeText(notice: OfflineNotice): string {
  const n = notice.count;
  const what = n === 1 ? "1 unsent message was" : `${n} unsent messages were`;
  switch (notice.reason) {
    case "access_lost":
      return `${what} removed from this device because you can no longer post in that conversation.`;
    case "scope_reset":
      return `${what} removed from this device because your company, account or access changed.`;
    case "expired":
      return `${n === 1 ? "1 unsent draft or message was" : `${n} unsent drafts or messages were`} older than 7 days and removed from this device.`;
  }
}

/** What a queued-message row shows and which actions it offers. */
export interface QueuedView {
  id: string;
  text: string;
  status: string;
  failed: boolean;
  canCancel: boolean;
  canRetry: boolean;
  canEdit: boolean;
  canDiscard: boolean;
}

/** Text to copy or share: the plain reading of the frozen body. */
export function queuedPlainText(item: QueuedSend): string {
  return item.payload.format ? messagePlainText(item.payload.body, { format: item.payload.format }) : item.payload.body;
}

function view(item: QueuedSend, held: boolean, offline: boolean): QueuedView {
  const failed = item.state === "failed";
  let status: string;
  if (failed) {
    status =
      "Not sent. " +
      (item.failure === "invalid" && item.failureMessage ? item.failureMessage : FAILURE_TEXT[item.failure ?? "invalid"]);
    // Any attempt without a definite answer may have been stored: editing
    // sends the text again under a new client ID, so say so (T024 M2).
    if (item.attempts - (item.answered ? 1 : 0) > 0) status += " An earlier attempt may have been delivered.";
  } else if (item.state === "sending") status = "Sending…";
  else if (held) status = "Waiting: an earlier message was not sent.";
  else if (offline) status = "Waiting for a connection. It is sent automatically.";
  else if (item.attempts > 0) status = "Waiting to retry.";
  else status = "Queued.";
  return {
    id: item.id,
    text: queuedPlainText(item),
    status,
    failed,
    canCancel: !failed && item.state !== "sending" && item.attempts === 0,
    canRetry: failed && item.failure !== "conflict" && item.failure !== "format_unsupported",
    canEdit: failed || (item.state === "queued" && item.attempts === 0),
    canDiscard: failed,
  };
}

interface PersistedDraft {
  conversationId: string;
  threadRootId: string;
  body: string;
  mentionIds: string[];
  mentionAll: boolean;
  replyToId: string;
  format: string;
  updatedAt: number;
  pending: SendInput | null;
}
interface OfflineRecord {
  v: number;
  scope: OfflineNamespace;
  savedAt: number;
  policy: OfflinePolicy;
  formats: string[] | null;
  drafts: PersistedDraft[];
  queue: QueuedSend[];
}

const nsKey = (s: OfflineNamespace) => JSON.stringify([s.serverOrigin, s.companyId, s.userId]);
const sameNs = (a: OfflineNamespace, b: OfflineNamespace) =>
  a.serverOrigin === b.serverOrigin && a.companyId === b.companyId && a.userId === b.userId;
const draftKey = (s: DraftScope) => JSON.stringify([s.conversationId, s.threadRootId ?? ""]);
const isString = (v: unknown): v is string => typeof v === "string";
const strings = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every(isString) ? (v as string[]) : null;

function payloadOf(raw: unknown): SendInput | null {
  const p = raw as Partial<SendInput> | null;
  if (!p || !isString(p.clientMessageId) || !p.clientMessageId || !isString(p.body) || !isString(p.replyToId))
    return null;
  const mentionIds = p.mentionIds === undefined ? undefined : strings(p.mentionIds);
  if (mentionIds === null || (p.mentionAll !== undefined && typeof p.mentionAll !== "boolean")) return null;
  if (p.format !== undefined && !isString(p.format)) return null;
  return freeze({
    clientMessageId: p.clientMessageId,
    body: p.body,
    replyToId: p.replyToId,
    ...(mentionIds ? { mentionIds } : {}),
    ...(p.mentionAll !== undefined ? { mentionAll: p.mentionAll } : {}),
    ...(p.format ? { format: p.format } : {}),
  });
}

function freeze(p: SendInput): Readonly<SendInput> {
  return Object.freeze({
    ...p,
    ...(p.mentionIds ? { mentionIds: Object.freeze([...p.mentionIds]) as unknown as string[] } : {}),
  });
}

function parseRecord(raw: string | null, scope: OfflineNamespace): OfflineRecord | null {
  if (!raw) return null;
  let r: OfflineRecord;
  try {
    r = JSON.parse(raw) as OfflineRecord;
  } catch {
    return null;
  }
  // Another scope's record (or another schema) is never used.
  if (!r || r.v !== OFFLINE_SCHEMA_VERSION || !r.scope || !sameNs(r.scope, scope)) return null;
  const drafts: PersistedDraft[] = [];
  for (const d of Array.isArray(r.drafts) ? r.drafts : []) {
    const mentionIds = strings(d?.mentionIds);
    if (
      !d ||
      !isString(d.conversationId) ||
      !d.conversationId ||
      !isString(d.threadRootId) ||
      !isString(d.body) ||
      !mentionIds ||
      typeof d.mentionAll !== "boolean" ||
      !isString(d.replyToId) ||
      !isString(d.format) ||
      !Number.isFinite(d.updatedAt)
    )
      continue;
    drafts.push({ ...d, mentionIds, pending: d.pending ? payloadOf(d.pending) : null });
  }
  const queue: QueuedSend[] = [];
  for (const q of Array.isArray(r.queue) ? r.queue : []) {
    const payload = payloadOf(q?.payload);
    if (
      !q ||
      !payload ||
      q.id !== payload.clientMessageId ||
      !isString(q.conversationId) ||
      !q.conversationId ||
      !isString(q.threadRootId) ||
      !Number.isFinite(q.createdAt) ||
      !Number.isFinite(q.order) ||
      !["queued", "sending", "failed"].includes(q.state) ||
      !Number.isSafeInteger(q.attempts) ||
      q.attempts < 0
    )
      continue;
    queue.push({
      ...scope,
      id: q.id,
      conversationId: q.conversationId,
      threadRootId: q.threadRootId,
      payload,
      createdAt: q.createdAt,
      order: q.order,
      // A send interrupted by the crash may have reached the server: it is
      // queued again under the same ID and the server deduplicates it.
      state: q.state === "sending" ? "queued" : q.state,
      attempts: q.attempts,
      ...(Number.isSafeInteger(q.memberEpoch) ? { memberEpoch: q.memberEpoch } : {}),
      ...(q.state === "failed" && q.failure ? { failure: q.failure } : {}),
      ...(q.state === "failed" && isString(q.failureMessage) ? { failureMessage: q.failureMessage } : {}),
      ...(q.state === "failed" && q.answered === true ? { answered: true } : {}),
    });
  }
  return {
    v: r.v,
    scope,
    savedAt: Number(r.savedAt) || 0,
    policy: r.policy === "device" ? "device" : "memory",
    formats: strings(r.formats),
    drafts,
    queue,
  };
}

/** The thread composer's wire body always replies to the thread root. */
function wirePayload(scope: DraftScope, payload: SendInput): Readonly<SendInput> {
  return freeze(scope.threadRootId ? { ...payload, replyToId: scope.threadRootId } : payload);
}

export class OfflineQueueFullError extends Error {
  constructor() {
    super(
      `At most ${OFFLINE_MAX_QUEUED_PER_ROOM} messages per conversation (${OFFLINE_MAX_QUEUED} in all) can wait for a connection. Your draft is still here.`,
    );
    this.name = "OfflineQueueFullError";
  }
}

export interface OfflineStoreOptions {
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class OfflineStore {
  private vault: OfflineVault | null = null;
  private readonly now: () => number;
  private readonly setTimer: (run: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private active: OfflineNamespace | null = null;
  private policyValue: OfflinePolicy | null = null;
  private formats: string[] | null = null;
  private formatsFresh = false;
  private generation = 0;
  private dead = false;
  private lane: Promise<unknown> = Promise.resolve();
  private hydrations = new Map<string, Promise<void>>();
  private ready = new Set<string>();
  private queue: QueuedSend[] = [];
  private settled = new Set<string>();
  private orderSeq = 0;
  private draftTimes = new Map<string, { body: string; at: number }>();
  private draftTimer: unknown = null;
  private listeners = new Set<() => void>();
  private deliveredListeners = new Set<(item: QueuedSend, response: unknown) => void>();
  private noticeList: OfflineNotice[] = [];
  private noticeSeq = 0;
  private flushing: Promise<FlushResult> | null = null;
  private again = false;
  /** Connectivity the platform reports (browser online/offline events). */
  private deviceOffline = false;
  /** Inferred from a request that got no answer; cleared by any answer. */
  private inferredOffline = false;
  private version = 0;
  private views = new Map<string, { version: number; rows: QueuedView[] }>();
  private noticeView: { version: number; rows: OfflineNotice[] } | null = null;
  private readonly unsubscribe: (() => void)[];

  constructor(options: OfflineStoreOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.unsubscribe = [subscribeDraft(() => this.draftsChanged()), subscribeDraftClears((c) => this.purge(c))];
  }

  /** The platform's vault, or null where durable storage is unavailable. */
  configure(vault: OfflineVault | null) {
    this.vault = vault;
  }

  /** Stops this instance (tests: the process that crashed). */
  dispose() {
    this.dead = true;
    this.generation++;
    for (const stop of this.unsubscribe) stop();
    if (this.draftTimer !== null) this.clearTimer(this.draftTimer);
  }

  get policy(): OfflinePolicy | null {
    return this.policyValue;
  }

  /** Whether drafts and queued sends are written to the device now. */
  get durable(): boolean {
    return !this.dead && !!this.vault && this.policyValue === "device";
  }

  /** No connection: reported by the platform, or seen by a request without an answer. */
  get offline(): boolean {
    return this.deviceOffline || this.inferredOffline;
  }

  /**
   * Clients report connectivity they observe (browser events). Coming back
   * online also clears what failed requests implied.
   */
  setOffline(offline: boolean) {
    if (this.deviceOffline === offline && (offline || !this.inferredOffline)) return;
    this.deviceOffline = offline;
    if (!offline) this.inferredOffline = false;
    this.changed();
  }

  private setInferredOffline(offline: boolean) {
    if (this.inferredOffline === offline) return;
    this.inferredOffline = offline;
    this.changed();
  }

  /** The scope this store serves now; restores it from the vault once. */
  attach(scope: OfflineNamespace): Promise<void> {
    const ns = { serverOrigin: scope.serverOrigin, companyId: scope.companyId, userId: scope.userId };
    const k = nsKey(ns);
    if (this.active && !sameNs(this.active, ns)) {
      // Normally a reset ran first; never keep another scope's queue in view.
      this.queue = this.queue.filter((q) => sameNs(q, ns));
      this.changed();
    }
    this.active = ns;
    let hydration = this.hydrations.get(k);
    if (!hydration) {
      hydration = this.hydrate(ns);
      this.hydrations.set(k, hydration);
    }
    return hydration;
  }

  /** True when this scope is attached, so sends to it can be queued. */
  serves(scope: OfflineNamespace): boolean {
    return !this.dead && !!this.active && sameNs(this.active, scope);
  }

  /** Applies the tenant policy the server advertised; absent means memory. */
  setPolicy(policy: OfflinePolicy | undefined) {
    const next: OfflinePolicy = policy === "device" ? "device" : "memory";
    if (next === this.policyValue) return;
    this.policyValue = next;
    if (next === "memory") void this.run(async () => this.vault?.wipe());
    else void this.persist();
  }

  /**
   * The formats the server advertises now (T021). Restored drafts written in
   * a format the server no longer supports fall back to their plain text.
   */
  setFormats(formats: readonly string[]) {
    this.formats = [...formats];
    this.formatsFresh = true;
    const ns = this.active;
    if (ns)
      for (const { scope, draft } of durableDraftEntries())
        if (sameNs(scope, ns) && draft.format && !formats.includes(draft.format))
          writeDraft(scope, { body: messagePlainText(draft.body, { format: draft.format }), format: undefined });
    void this.persist();
  }

  /** The formats a restored scope was written with (until the server answers). */
  get restoredFormats(): readonly string[] | null {
    return this.formatsFresh ? null : this.formats;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Called after the server stored a queued send (to refresh open views). */
  onDelivered(listener: (item: QueuedSend, response: unknown) => void) {
    this.deliveredListeners.add(listener);
    return () => {
      this.deliveredListeners.delete(listener);
    };
  }

  private changed() {
    // Only a waiting send implies the connection is down; with none left
    // (sent, cancelled, edited) the composer behaves as online again.
    if (this.inferredOffline && !this.items().some((q) => q.state !== "failed")) this.inferredOffline = false;
    this.version++;
    this.listeners.forEach((l) => l());
  }

  /** Queued sends of the active scope, in send order. */
  items(conversationId?: string): QueuedSend[] {
    const ns = this.active;
    if (!ns) return [];
    return this.queue
      .filter((q) => sameNs(q, ns) && (!conversationId || q.conversationId === conversationId))
      .sort((a, b) => a.order - b.order);
  }

  /** Whether a room has anything queued; new sends then queue behind it. */
  has(conversationId: string): boolean {
    return this.items(conversationId).length > 0;
  }

  /** Stable rows for a composer (useSyncExternalStore snapshot). */
  rows(conversationId: string, threadRootId = ""): QueuedView[] {
    const k = conversationId + "\u0000" + threadRootId;
    const cached = this.views.get(k);
    if (cached && cached.version === this.version) return cached.rows;
    const room = this.items(conversationId);
    let held = false;
    const rows: QueuedView[] = [];
    for (const item of room) {
      if (item.threadRootId === threadRootId) rows.push(view(item, held && item.state !== "failed", this.offline));
      if (item.state === "failed") held = true;
    }
    this.views.set(k, { version: this.version, rows });
    return rows;
  }

  notices(): OfflineNotice[] {
    if (this.noticeView?.version !== this.version) this.noticeView = { version: this.version, rows: [...this.noticeList] };
    return this.noticeView.rows;
  }

  dismissNotice(id: number) {
    this.noticeList = this.noticeList.filter((n) => n.id !== id);
    this.changed();
  }

  private notice(reason: OfflineNoticeReason, count: number, conversationId?: string) {
    if (count < 1) return;
    const same = this.noticeList.find((n) => n.reason === reason && n.conversationId === conversationId);
    if (same) same.count += count;
    else
      this.noticeList.push({
        id: ++this.noticeSeq,
        reason,
        count,
        ...(conversationId ? { conversationId } : {}),
      });
  }

  /**
   * Queues a send and clears the composer in the same step, then writes both
   * to the vault before returning. `attempts` > 0 adopts a payload whose
   * request may already have reached the server (same ID, deduplicated).
   */
  async enqueue(
    scope: DraftScope,
    payload: SendInput,
    options: { memberEpoch?: number; attempts?: number } = {},
  ): Promise<QueuedSend> {
    if (!this.serves(scope)) throw new Error("Messages cannot wait for a connection in this workspace.");
    const existing = this.queue.find((q) => q.id === payload.clientMessageId);
    if (existing) return existing;
    const room = this.items(scope.conversationId);
    if (room.length >= OFFLINE_MAX_QUEUED_PER_ROOM || this.items().length >= OFFLINE_MAX_QUEUED)
      throw new OfflineQueueFullError();
    const item: QueuedSend = {
      serverOrigin: scope.serverOrigin,
      companyId: scope.companyId,
      userId: scope.userId,
      id: payload.clientMessageId,
      conversationId: scope.conversationId,
      threadRootId: scope.threadRootId ?? "",
      payload: wirePayload(scope, payload),
      createdAt: this.now(),
      order: ++this.orderSeq,
      state: "queued",
      attempts: options.attempts ?? 0,
      ...(options.memberEpoch ? { memberEpoch: options.memberEpoch } : {}),
    };
    this.queue.push(item);
    this.settled.delete(item.id);
    markDraftDurable(scope);
    writeDraft(scope, {
      body: "",
      mentionIds: [],
      mentionAll: false,
      replyToId: "",
      pendingPayload: null,
      error: "",
      busy: false,
      format: undefined,
    });
    this.changed();
    await this.persist();
    return item;
  }

  /** Writes the current drafts and queue now (before a request that needs them). */
  persistNow(): Promise<void> {
    return this.persist();
  }

  /** Removes a queued send that never left the device. */
  cancel(id: string): boolean {
    const item = this.queue.find((q) => q.id === id);
    if (!item || item.state !== "queued" || item.attempts > 0) return false;
    return this.remove(item);
  }

  /** Removes a failed send (the user copied it or gave up). */
  discard(id: string): boolean {
    const item = this.queue.find((q) => q.id === id);
    if (!item || (item.state !== "failed" && !(item.state === "queued" && item.attempts === 0))) return false;
    return this.remove(item);
  }

  /** Puts a failed send back in line under the same client ID. */
  retry(id: string): boolean {
    const item = this.queue.find((q) => q.id === id);
    if (!item || item.state !== "failed" || item.failure === "conflict" || item.failure === "format_unsupported")
      return false;
    item.state = "queued";
    delete item.failure;
    delete item.failureMessage;
    delete item.nextAttemptAt;
    delete item.answered;
    // A send that expired gets a new window when the user asks again.
    if (this.now() - item.createdAt > OFFLINE_SEND_WINDOW_MS) item.createdAt = this.now();
    this.changed();
    void this.persist();
    return true;
  }

  /**
   * Moves a failed (or never sent) message back into its empty composer so it
   * can be edited and sent as a new message. False if the composer has text.
   */
  restoreToDraft(id: string): boolean {
    const item = this.queue.find((q) => q.id === id);
    if (!item || !(item.state === "failed" || (item.state === "queued" && item.attempts === 0))) return false;
    const scope: DraftScope = {
      serverOrigin: item.serverOrigin,
      companyId: item.companyId,
      userId: item.userId,
      conversationId: item.conversationId,
      ...(item.threadRootId ? { threadRootId: item.threadRootId } : {}),
    };
    const current = readDraft(scope);
    if (current.body.trim() || current.pendingPayload) return false;
    const plain = item.failure === "format_unsupported";
    markDraftDurable(scope);
    writeDraft(scope, {
      body: plain ? queuedPlainText(item) : item.payload.body,
      mentionIds: [...(item.payload.mentionIds ?? [])],
      mentionAll: !!item.payload.mentionAll,
      replyToId: item.threadRootId ? "" : item.payload.replyToId,
      error: "",
      format: plain ? undefined : item.payload.format,
    });
    return this.remove(item);
  }

  private remove(item: QueuedSend): boolean {
    this.queue = this.queue.filter((q) => q !== item);
    this.settled.add(item.id);
    this.changed();
    void this.persist();
    return true;
  }

  /** A room boundary (T016) or a company clear purges the matching sends. */
  private purge(c: DraftClear) {
    const gone = this.queue.filter(
      (q) => q.companyId === c.company && q.userId === c.user && (!c.conversation || q.conversationId === c.conversation),
    );
    if (!gone.length) return;
    this.queue = this.queue.filter((q) => !gone.includes(q));
    for (const q of gone) this.settled.add(q.id);
    this.notice("access_lost", gone.length, c.conversation);
    this.changed();
    void this.persist();
  }

  /**
   * Sends the queue, in order per room, after an authorized room read. A
   * failure holds the rest of that room; a lost room is purged with a notice.
   */
  flush(deps: FlushDeps): Promise<FlushResult> {
    if (this.flushing) {
      this.again = true;
      return this.flushing;
    }
    // A reset (company switch, logout, denial) ends this run: its requests are
    // bound to the old scope and must never carry the next scope's items.
    const gen = this.generation;
    const run = (async () => {
      let result: FlushResult;
      let rounds = 0;
      do {
        this.again = false;
        result = await this.flushOnce(deps, gen);
      } while (this.again && !result.offline && gen === this.generation && !this.dead && ++rounds < 5);
      return result;
    })();
    const done = run.finally(() => {
      if (this.flushing === done) this.flushing = null;
    });
    this.flushing = done;
    return done;
  }

  private async flushOnce(deps: FlushDeps, gen: number): Promise<FlushResult> {
    const result: FlushResult = { delivered: [], failed: [], purged: 0, offline: false };
    const ns = this.active;
    if (!ns || this.dead || gen !== this.generation) return result;
    if (deps.scope && !sameNs(deps.scope, ns)) return result;
    await this.hydrations.get(nsKey(ns));
    const live = () => gen === this.generation && !this.dead && !!this.active && sameNs(this.active, ns);
    // Stops this flush for now. Only a request without any answer means the
    // connection is down; a 5xx or 429 is retried later without that claim.
    const offline = (e: unknown) => {
      result.offline = true;
      if (!(e as { status?: number } | null)?.status) this.setInferredOffline(true);
      return result;
    };
    const rooms = [...new Set(this.items().map((q) => q.conversationId))];
    for (const room of rooms) {
      if (!live()) return result;
      let items = this.items(room);
      if (!items.length) continue;
      const now = this.now();
      let expired = false;
      for (const item of items)
        if (item.state === "queued" && now - item.createdAt > OFFLINE_SEND_WINDOW_MS) {
          this.fail(item, "expired");
          result.failed.push(item.id);
          expired = true;
        }
      if (expired) await this.persist();
      if (!live()) return result;
      if (items[0].state === "failed" || (items[0].nextAttemptAt ?? 0) > now) continue;
      let check: RoomCheck;
      try {
        check = await deps.checkRoom(room);
      } catch (e) {
        if (!live()) return result;
        const kind = classifySendError(e);
        if (kind === "transient") return offline(e);
        if (kind === "session") return result;
        if (kind === "access") check = { access: "gone" };
        else continue;
      }
      if (!live()) return result;
      this.setInferredOffline(false);
      items = this.items(room);
      if (
        check.access === "gone" ||
        (check.memberEpoch !== undefined && items.some((q) => q.memberEpoch !== undefined && q.memberEpoch !== check.memberEpoch))
      ) {
        // Removed, or removed and re-added: an authorization boundary. The
        // room's drafts and queued sends are purged (with a notice).
        result.purged += items.length;
        clearConversationDrafts(ns.companyId, ns.userId, room);
        continue;
      }
      if (check.canPost === false) {
        if (items[0].state !== "failed") {
          this.fail(items[0], "not_allowed");
          result.failed.push(items[0].id);
          await this.persist();
        }
        continue;
      }
      for (const item of items) {
        if (!live()) return result;
        if (!this.queue.includes(item)) continue;
        if (item.state === "failed") break;
        const formats = deps.formats?.() ?? null;
        if (item.payload.format && formats && !formats.includes(item.payload.format)) {
          this.fail(item, "format_unsupported");
          result.failed.push(item.id);
          await this.persist();
          break;
        }
        item.state = "sending";
        item.attempts++;
        delete item.nextAttemptAt;
        delete item.answered;
        this.changed();
        // The attempt is on the device before the request leaves it.
        await this.persist();
        if (!live()) return result;
        if (!this.queue.includes(item)) break;
        let response: unknown;
        try {
          response = await deps.send(item);
        } catch (e) {
          if (!live()) return result;
          if (!this.queue.includes(item)) break;
          const kind = classifySendError(e);
          const status = (e as { status?: number }).status;
          if (kind === "transient" || kind === "session") {
            item.state = "queued";
            if (typeof status === "number" && status >= 400)
              item.nextAttemptAt = this.now() + Math.min(60_000, 1000 * 2 ** Math.min(item.attempts, 6));
            this.changed();
            await this.persist();
            return kind === "transient" ? offline(e) : result;
          }
          // The server answered this attempt: it was not stored under this ID
          // now (only earlier attempts can have an unknown outcome).
          item.answered = true;
          if (kind === "access") {
            // 403/404 can mean the room is gone or only this message's reply
            // source: an authorized read of the room decides (T016 pattern).
            let again: RoomCheck;
            try {
              again = await deps.checkRoom(room);
            } catch (e2) {
              if (!live()) return result;
              if (classifySendError(e2) !== "access") {
                item.state = "queued";
                this.changed();
                await this.persist();
                return offline(e2);
              }
              again = { access: "gone" };
            }
            if (!live()) return result;
            if (again.access === "gone") {
              result.purged += this.items(room).length;
              clearConversationDrafts(ns.companyId, ns.userId, room);
              break;
            }
            this.fail(item, status === 404 ? "source_missing" : "not_allowed");
          } else this.fail(item, kind === "conflict" ? "conflict" : "invalid", (e as Error)?.message);
          result.failed.push(item.id);
          await this.persist();
          break;
        }
        if (!live()) return result;
        this.setInferredOffline(false);
        this.queue = this.queue.filter((q) => q !== item);
        this.settled.add(item.id);
        result.delivered.push(item.id);
        this.changed();
        for (const listener of this.deliveredListeners) listener(item, response);
        await this.persist();
      }
    }
    return result;
  }

  private fail(item: QueuedSend, failure: OfflineFailure, message?: string) {
    item.state = "failed";
    item.failure = failure;
    if (failure === "invalid" && message) item.failureMessage = message;
    else delete item.failureMessage;
    delete item.nextAttemptAt;
    this.changed();
  }

  /** T018: every reset reason clears memory and wipes the vault (key first). */
  reset(reason: ScopeResetReason) {
    const unsent = this.queue.length;
    this.generation++;
    this.queue = [];
    this.settled.clear();
    this.draftTimes.clear();
    this.flushing = null;
    this.again = false;
    this.inferredOffline = false;
    if (this.draftTimer !== null) {
      this.clearTimer(this.draftTimer);
      this.draftTimer = null;
    }
    // The next scope sees only a count, never the previous scope's rooms.
    this.noticeList = [];
    if (reason !== "logout") this.notice("scope_reset", unsent);
    this.formats = null;
    this.formatsFresh = false;
    if (reason !== "denied") {
      this.active = null;
      this.policyValue = null;
    }
    this.hydrations.clear();
    this.ready.clear();
    if (this.active) {
      // Same user and company: nothing to restore (the vault is being wiped);
      // later writes go to the vault after the wipe.
      const k = nsKey(this.active);
      this.ready.add(k);
      this.hydrations.set(k, Promise.resolve());
    }
    const vault = this.vault;
    if (vault) {
      // Now (stops anything readable at once), and again after a write that
      // was already in progress.
      void vault.wipe().catch(() => {});
      void this.run(async () => vault.wipe());
    }
    this.changed();
  }

  private run<T>(op: () => Promise<T>): Promise<T | undefined> {
    const gen = this.generation;
    const p = this.lane
      .catch(() => {})
      .then(() => (gen === this.generation && !this.dead ? op() : undefined));
    this.lane = p.catch(() => {});
    return p;
  }

  private hydrate(ns: OfflineNamespace): Promise<void> {
    const k = nsKey(ns);
    return this.run(async () => {
      let raw: string | null = null;
      if (this.vault)
        try {
          raw = await this.vault.read(offlineRecordName(ns));
        } catch {
          raw = null;
        }
      if (this.dead || !this.active || !sameNs(this.active, ns)) {
        // Another scope was attached meanwhile: hydrate again on return.
        this.hydrations.delete(k);
        return;
      }
      this.ready.add(k);
      const record = parseRecord(raw, ns);
      if (record) this.restore(ns, record);
      // Normalize the stored record (pruned, expired) without waiting.
      if (record) void this.persist();
    }).then(() => undefined);
  }

  private restore(ns: OfflineNamespace, record: OfflineRecord) {
    const now = this.now();
    const age = (t: number) => Math.max(0, now - t);
    if (record.policy === "device" && this.policyValue === null) this.policyValue = "device";
    if (record.formats && !this.formatsFresh) this.formats = record.formats;
    let expired = 0;
    const restoredQueue: QueuedSend[] = [];
    for (const d of record.drafts) {
      if (age(d.updatedAt) > OFFLINE_RETENTION_MS) {
        expired++;
        continue;
      }
      const scope: DraftScope = {
        ...ns,
        conversationId: d.conversationId,
        ...(d.threadRootId ? { threadRootId: d.threadRootId } : {}),
      };
      markDraftDurable(scope);
      if (d.pending) {
        // A send that was waiting for its answer when the app stopped: it
        // continues under the same client ID (the server deduplicates).
        if (!this.settled.has(d.pending.clientMessageId) && !this.queue.some((q) => q.id === d.pending!.clientMessageId))
          restoredQueue.push({
            ...ns,
            id: d.pending.clientMessageId,
            conversationId: d.conversationId,
            threadRootId: d.threadRootId,
            payload: wirePayload(scope, d.pending),
            createdAt: d.updatedAt,
            order: 0,
            state: "queued",
            attempts: 1,
          });
        continue;
      }
      const current = readDraft(scope);
      if (!current.body && !current.pendingPayload && d.body)
        writeDraft(scope, {
          body: d.body,
          mentionIds: [...d.mentionIds],
          mentionAll: d.mentionAll,
          replyToId: d.replyToId,
          format: d.format || undefined,
        });
      this.draftTimes.set(draftKey(scope), { body: d.body, at: d.updatedAt });
    }
    for (const q of record.queue) {
      if (this.settled.has(q.id) || this.queue.some((x) => x.id === q.id)) continue;
      if (age(q.createdAt) > OFFLINE_RETENTION_MS) {
        expired++;
        continue;
      }
      restoredQueue.push(q);
    }
    // Restored sends go first, in their original order.
    restoredQueue.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
    let order = 0;
    for (const q of restoredQueue) q.order = ++order;
    for (const q of this.queue) q.order = ++order;
    this.orderSeq = order;
    this.queue = [...restoredQueue, ...this.queue];
    this.notice("expired", expired);
    if (this.formatsFresh && this.formats) this.setFormats(this.formats);
    this.changed();
  }

  private draftsChanged() {
    if (!this.durable || !this.active) return;
    if (this.draftTimer !== null) this.clearTimer(this.draftTimer);
    this.draftTimer = this.setTimer(() => {
      this.draftTimer = null;
      void this.persist();
    }, OFFLINE_DRAFT_DELAY_MS);
  }

  /** Builds the record when the write runs, so it is never older than memory. */
  private persist(): Promise<void> {
    return this.run(async () => {
      const ns = this.active;
      const vault = this.vault;
      if (!ns || !vault || !this.durable || !this.ready.has(nsKey(ns))) return;
      const record = this.record(ns);
      const name = offlineRecordName(ns);
      if (!record.drafts.length && !record.queue.length) await vault.remove(name);
      else await vault.write(name, JSON.stringify(record));
    }).then(
      () => undefined,
      () => undefined,
    );
  }

  private record(ns: OfflineNamespace): OfflineRecord {
    const now = this.now();
    const drafts: PersistedDraft[] = [];
    const seen = new Set<string>();
    for (const { scope, draft } of durableDraftEntries()) {
      if (!sameNs(scope, ns)) continue;
      const k = draftKey(scope);
      seen.add(k);
      const last = this.draftTimes.get(k);
      const at = last && last.body === draft.body ? last.at : now;
      this.draftTimes.set(k, { body: draft.body, at });
      drafts.push({
        conversationId: scope.conversationId,
        threadRootId: scope.threadRootId ?? "",
        body: draft.body,
        mentionIds: [...draft.mentionIds],
        mentionAll: draft.mentionAll,
        replyToId: draft.replyToId,
        format: draft.format ?? (this.formats?.find((f) => f) ?? ""),
        updatedAt: at,
        pending: draft.pendingPayload ? wirePayload(scope, draft.pendingPayload) : null,
      });
    }
    for (const k of [...this.draftTimes.keys()]) if (!seen.has(k)) this.draftTimes.delete(k);
    drafts.sort((a, b) => b.updatedAt - a.updatedAt);
    // Unknown-outcome sends are always kept; plain drafts are bounded.
    const kept = drafts.filter((d, i) => d.pending || i < OFFLINE_MAX_DRAFTS);
    return {
      v: OFFLINE_SCHEMA_VERSION,
      scope: ns,
      savedAt: now,
      policy: "device",
      formats: this.formats,
      drafts: kept,
      queue: this.items().map((q) => ({ ...q })),
    };
  }

  /** Resolves when every vault operation queued so far has finished. */
  async idle(): Promise<void> {
    let last: Promise<unknown>;
    do {
      last = this.lane;
      await last.catch(() => {});
    } while (last !== this.lane);
  }
}

/** The process-wide store both clients use (registered as a scope store). */
export const offlineStore = new OfflineStore();

/**
 * T024: reads the tenant's offline storage policy (connect/v2/capabilities)
 * and applies it with the negotiated formats. Only a definite answer turns
 * device storage off: a 404 (an older server without the endpoint) or another
 * final 4xx means memory only. A request without an answer, 408, 425, 429, a
 * 5xx or a 401 keeps the policy restored with the vault record and is tried
 * again later, so a server blip at start never wipes restored drafts.
 * Returns a stop function.
 */
export function watchOfflinePolicy(
  store: OfflineStore,
  options: {
    recall(): MessageCapabilities | null;
    remember(capabilities: MessageCapabilities): void;
    load(): Promise<unknown>;
    retryMs?: number;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (handle: unknown) => void;
  },
): () => void {
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let live = true;
  let timer: unknown = null;
  const apply = () => {
    const known = options.recall();
    if (!known) return false;
    store.setPolicy(known.offlineStorage);
    store.setFormats(["", ...known.messageFormats]);
    return true;
  };
  const fetch = () => {
    timer = null;
    options
      .load()
      .then((raw) => {
        if (!live) return;
        options.remember(parseMessageCapabilities(raw));
        apply();
      })
      .catch((e) => {
        if (!live) return;
        const kind = classifySendError(e);
        if (kind === "transient" || kind === "session") timer = setTimer(fetch, options.retryMs ?? OFFLINE_RETRY_INTERVAL_MS);
        else store.setPolicy(undefined);
      });
  };
  if (!apply()) fetch();
  return () => {
    live = false;
    if (timer !== null) clearTimer(timer);
  };
}

/**
 * Drives flushes: now, on demand (reconnect, foreground, a new item) and on an
 * interval while anything is queued. No background-send guarantee: it runs
 * only while the app runs.
 */
export function startOfflineRunner(
  store: OfflineStore,
  deps: FlushDeps,
  options: { interval?: number; setInterval?: typeof setInterval; clearInterval?: typeof clearInterval } = {},
) {
  let stopped = false;
  const kick = () => {
    if (stopped || !store.items().some((q) => q.state !== "failed")) return Promise.resolve(null);
    return store.flush(deps).catch(() => null);
  };
  const every = options.setInterval ?? setInterval;
  const cancel = options.clearInterval ?? clearInterval;
  const timer = every(() => void kick(), options.interval ?? OFFLINE_RETRY_INTERVAL_MS);
  const unsubscribe = store.subscribe(() => {
    // A newly queued item is tried at once.
    if (!store.offline && store.items().some((q) => q.state === "queued" && q.attempts === 0)) void kick();
  });
  void kick();
  return {
    kick,
    stop() {
      stopped = true;
      cancel(timer);
      unsubscribe();
    },
  };
}
