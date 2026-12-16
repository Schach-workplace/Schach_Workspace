// Connect 2.0 T011 (C08): reviewed selected-message export shared by web and
// native clients. The server (A49) accepts 1–100 distinct messages and, when a
// retry key is sent, rejects the export if any selected message no longer has
// the reviewed revision. One retry key per reviewed export makes retries
// replay the same audit record instead of creating another one.
export const EXPORT_SELECTION_LIMIT = 100;

/** Message ID → revision the user reviewed when selecting it. */
export type ExportSelection = Readonly<Record<string, number>>;

export interface ExportCandidate {
  id: string;
  revision: number;
  removed?: boolean;
}

export const INDEPENDENT_COPY_CONFIRMATION =
  "I understand this creates an independent copy that can be shared outside this conversation and cannot be recalled.";

/**
 * Adds or removes one message. Adding beyond the limit leaves the selection
 * unchanged and reports `limited` so the UI can explain why.
 */
export function toggleExportSelection(
  selection: ExportSelection,
  message: ExportCandidate,
  checked: boolean,
  limit = EXPORT_SELECTION_LIMIT,
): { selection: ExportSelection; limited: boolean } {
  if (!checked) {
    if (!(message.id in selection)) return { selection, limited: false };
    const next = { ...selection };
    delete next[message.id];
    return { selection: next, limited: false };
  }
  if (message.id in selection || message.removed) return { selection, limited: false };
  if (Object.keys(selection).length >= limit) return { selection, limited: true };
  return { selection: { ...selection, [message.id]: message.revision }, limited: false };
}

/** IDs whose loaded revision differs from the reviewed one, or that were removed/unloaded. */
export function changedExportSelection(
  selection: ExportSelection,
  loaded: readonly ExportCandidate[],
): string[] {
  const current = new Map(loaded.filter((m) => !m.removed).map((m) => [m.id, m.revision]));
  return Object.entries(selection)
    .filter(([id, revision]) => current.get(id) !== revision)
    .map(([id]) => id);
}

/** Stable identity of what the user reviewed: selection, revisions and purpose. */
export function exportFingerprint(selection: ExportSelection, purpose: string): string {
  const pairs = Object.entries(selection)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([id, revision]) => `${id}@${revision}`);
  return JSON.stringify([pairs, purpose.trim()]);
}

export interface FrozenRetryKey {
  key: string;
  fingerprint: string;
}

/**
 * Reuses the previous key while the reviewed export is unchanged; a changed
 * selection, revision or purpose is a different export and gets a new key.
 */
export function frozenExportRetryKey(
  previous: FrozenRetryKey | null,
  fingerprint: string,
  createKey: () => string,
): FrozenRetryKey {
  return previous && previous.fingerprint === fingerprint
    ? previous
    : { key: createKey(), fingerprint };
}

// The last frozen key per conversation outlives the dialog, so closing and
// reopening after an ambiguous failure (e.g. a lost response) retries with the
// same key and the server replays the one audit instead of creating another.
const rememberedRetryKeys = new Map<string, FrozenRetryKey>();

/** `scope` identifies company + conversation, e.g. `${companyId}:${conversationId}`. */
export function recallExportRetryKey(scope: string): FrozenRetryKey | null {
  return rememberedRetryKeys.get(scope) ?? null;
}

/** Stores the frozen key for a scope; `null` forgets it after a completed export. */
export function rememberExportRetryKey(scope: string, frozen: FrozenRetryKey | null) {
  if (frozen) rememberedRetryKeys.set(scope, frozen);
  else rememberedRetryKeys.delete(scope);
}

/** Forgets every frozen key (logout and company switch, T018.02). */
export function clearExportRetryKeys() {
  rememberedRetryKeys.clear();
}

/** Request body for POST /conversations/{id}/exports in conversation order. */
export function exportRequestBody(input: {
  policyVersion: number;
  loaded: readonly ExportCandidate[];
  selection: ExportSelection;
  purpose: string;
  retryKey: string;
}) {
  const messageIds = input.loaded.filter((m) => m.id in input.selection).map((m) => m.id);
  return {
    expectedPolicyVersion: input.policyVersion,
    messageIds,
    messageRevisions: Object.fromEntries(messageIds.map((id) => [id, input.selection[id]])),
    purpose: input.purpose.trim(),
    acknowledgedIndependentCopy: true,
    retryKey: input.retryKey,
  };
}
