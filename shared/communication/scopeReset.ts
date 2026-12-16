// T018.02: one teardown for every client store that holds company or user data.
//
// Each client registers its scoped stores (drafts, retry attempts, frozen export
// keys, captures, shared realtime sockets, remembered preferences) once at module
// load. Logout, a company switch and a hard denial then call resetConnectScope,
// so a store added later cannot be forgotten at one of the call sites.

/** Why the scope ends. `denied` keeps transport that still-mounted views need. */
export type ScopeResetReason = "logout" | "company_switch" | "denied";

type ScopeReset = (reason: ScopeResetReason) => void;

const resets = new Map<string, ScopeReset>();

/** Registers (or replaces) a named store teardown. Returns an unregister function. */
export function registerScopeReset(name: string, reset: ScopeReset): () => void {
  resets.set(name, reset);
  return () => {
    if (resets.get(name) === reset) resets.delete(name);
  };
}

/** Names of the registered stores, in registration order. */
export function registeredScopeResets(): string[] {
  return [...resets.keys()];
}

/**
 * Clears every registered store. A failing store never stops the others: the
 * remaining private data is still erased, and the names of the stores that
 * cleared are returned. `keep` names stores the caller narrows itself (for
 * example business attempts filtered to a new read graph).
 */
export function resetConnectScope(reason: ScopeResetReason, keep: readonly string[] = []): string[] {
  const cleared: string[] = [];
  for (const [name, reset] of [...resets]) {
    if (keep.includes(name)) continue;
    try {
      reset(reason);
      cleared.push(name);
    } catch {
      // Isolated: one broken store must not keep another store's data alive.
    }
  }
  return cleared;
}
