export interface DraftScope {
  serverOrigin: string;
  companyId: string;
  userId: string;
  conversationId: string;
  threadRootId?: string;
}
export interface SendInput {
  clientMessageId: string;
  body: string;
  replyToId: string;
  mentionIds?: string[];
  mentionAll?: boolean;
  /** T021: sent only when the server advertised the format. */
  format?: string;
}
export interface Draft {
  body: string;
  mentionIds: string[];
  mentionAll: boolean;
  replyToId: string;
  pendingPayload: SendInput | null;
  error: string;
  busy: boolean;
  /**
   * T024: the rich format a restored durable draft was written in. Set only by
   * the offline store; when the server stops advertising it, the body falls
   * back to plain text (messagePlainText) and this is cleared.
   */
  format?: string;
}
const empty: Draft = {
  body: "",
  mentionIds: [],
  mentionAll: false,
  replyToId: "",
  pendingPayload: null,
  error: "",
  busy: false,
};
const entries = new Map<string, { scope: DraftScope; draft: Draft }>();
const key = (s: DraftScope) =>
  JSON.stringify([
    s.serverOrigin,
    s.companyId,
    s.userId,
    s.conversationId,
    s.threadRootId ?? "",
  ]);
export interface HistoryPosition {
  oldestSequence: number;
  anchorId?: string;
  offset?: number;
  atBottom?: boolean;
  policyKey?: string;
}
const positions = new Map<
  string,
  { scope: DraftScope; value: HistoryPosition }
>();
export function readHistoryPosition(scope: DraftScope) {
  return positions.get(key(scope))?.value;
}
export function writeHistoryPosition(
  scope: DraftScope,
  value: Partial<HistoryPosition>,
) {
  positions.set(key(scope), {
    scope,
    value: {
      oldestSequence: Infinity,
      ...readHistoryPosition(scope),
      ...value,
    },
  });
}
/**
 * T016.03: applied replay checkpoints. Process memory only (like drafts and
 * history positions; no platform persists conversation content to disk), keyed
 * by server, company, user and room, valid only under the same room policy
 * key, bounded in count and age, and cleared with drafts on logout, company
 * switch, access denial and room boundaries.
 */
export const MAX_REPLAY_CHECKPOINTS = 20;
export const REPLAY_CHECKPOINT_TTL_MS = 24 * 60 * 60 * 1000;
const checkpoints = new Map<
  string,
  { scope: DraftScope; policyKey: string; value: unknown; savedAt: number }
>();
export function readReplayCheckpoint<T = unknown>(
  scope: DraftScope,
  policyKey: string,
  now = Date.now(),
): T | undefined {
  const k = key(scope);
  const entry = checkpoints.get(k);
  if (!entry) return undefined;
  if (
    entry.policyKey !== policyKey ||
    now - entry.savedAt > REPLAY_CHECKPOINT_TTL_MS ||
    now < entry.savedAt
  ) {
    checkpoints.delete(k);
    return undefined;
  }
  return entry.value as T;
}
/** Store the applied checkpoint; null removes it. */
export function writeReplayCheckpoint(
  scope: DraftScope,
  policyKey: string,
  value: unknown,
  now = Date.now(),
) {
  const k = key(scope);
  checkpoints.delete(k);
  if (value === null || value === undefined) return;
  checkpoints.set(k, { scope, policyKey, value, savedAt: now });
  while (checkpoints.size > MAX_REPLAY_CHECKPOINTS)
    checkpoints.delete(checkpoints.keys().next().value as string);
}
const matches = (
  scope: DraftScope,
  company: string,
  user: string,
  conversation?: string,
) =>
  scope.companyId === company &&
  scope.userId === user &&
  (!conversation ||
    scope.conversationId === conversation ||
    scope.conversationId.startsWith(conversation + ":publication:"));
const listeners = new Set<() => void>();
export function subscribeDraft(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const notify = () => listeners.forEach((l) => l());
/**
 * T024.01: chat composer scopes opted into durable storage (where the tenant
 * policy allows it). Form editors and other draft users stay memory-only.
 */
const durable = new Set<string>();
export function markDraftDurable(scope: DraftScope) {
  durable.add(key(scope));
}
/** The opted-in drafts that hold something worth restoring. */
export function durableDraftEntries(): { scope: DraftScope; draft: Draft }[] {
  const rows: { scope: DraftScope; draft: Draft }[] = [];
  for (const [k, v] of entries)
    if (durable.has(k) && (v.draft.body !== "" || v.draft.pendingPayload)) rows.push(v);
  return rows;
}
/** What a boundary cleared: one room, or every room of a company and user. */
export interface DraftClear {
  company: string;
  user: string;
  conversation?: string;
}
const clearListeners = new Set<(cleared: DraftClear) => void>();
/** T024: the offline queue purges a room's queued sends with its drafts. */
export function subscribeDraftClears(listener: (cleared: DraftClear) => void) {
  clearListeners.add(listener);
  return () => {
    clearListeners.delete(listener);
  };
}
const cleared = (c: DraftClear) => clearListeners.forEach((l) => l(c));
/**
 * T024 tests only: a process restart. Memory is lost but nothing is reset,
 * so durable storage keeps what it held (unlike clearAllDrafts).
 */
export function forgetDraftMemoryForRestart() {
  entries.clear();
  positions.clear();
  checkpoints.clear();
  durable.clear();
  notify();
}
export function readDraft(scope: DraftScope): Draft {
  return entries.get(key(scope))?.draft ?? empty;
}
export function writeDraft(scope: DraftScope, draft: Partial<Draft>) {
  entries.set(key(scope), { scope, draft: { ...readDraft(scope), ...draft } });
  notify();
}
export function clearDraft(scope: DraftScope) {
  entries.delete(key(scope));
  notify();
}
export function clearAllDrafts() {
  entries.clear();
  positions.clear();
  checkpoints.clear();
  durable.clear();
  notify();
}
export function clearCompanyDrafts(company: string, user: string) {
  for (const [k, v] of positions)
    if (matches(v.scope, company, user)) positions.delete(k);
  for (const [k, v] of checkpoints)
    if (matches(v.scope, company, user)) checkpoints.delete(k);
  for (const [k, v] of entries)
    if (v.scope.companyId === company && v.scope.userId === user)
      entries.delete(k);
  cleared({ company, user });
  notify();
}
export function clearConversationDrafts(
  company: string,
  user: string,
  conversation: string,
) {
  for (const [k, v] of positions)
    if (
      matches(v.scope, company, user, conversation) ||
      (matches(v.scope, company, user) &&
        v.scope.conversationId === "$navigation" &&
        v.value.anchorId === conversation)
    )
      positions.delete(k);
  for (const [k, v] of checkpoints)
    if (matches(v.scope, company, user, conversation)) checkpoints.delete(k);
  for (const [k, v] of entries)
    if (matches(v.scope, company, user, conversation)) entries.delete(k);
  cleared({ company, user, conversation });
  notify();
}
/** Quote/source changes cannot mutate a frozen ambiguous send. Clear unsafe intent. */
export function clearDraftSources(
  company: string,
  user: string,
  conversation: string,
  ids: string[],
) {
  for (const [k, v] of entries) {
    if (
      v.scope.companyId !== company ||
      v.scope.userId !== user ||
      v.scope.conversationId !== conversation
    )
      continue;
    if (
      ids.includes(v.draft.replyToId) ||
      ids.includes(v.draft.pendingPayload?.replyToId ?? "")
    )
      entries.set(k, {
        ...v,
        draft: {
          ...v.draft,
          replyToId: "",
          error: v.draft.pendingPayload
            ? "Reply source changed. Frozen retry retains its original identity."
            : "Reply source changed. Choose the current source before replying.",
        },
      });
  }
  notify();
}

/** Confirmed source denial erases every authored editor for that exact source. */
export function clearFormPrefix(company: string, user: string, prefix: string) {
  for (const [k, v] of entries)
    if (
      matches(v.scope, company, user) &&
      v.scope.conversationId.startsWith(prefix)
    )
      entries.delete(k);
  notify();
}
