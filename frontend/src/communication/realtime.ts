import { RealtimeConnection, type RealtimeSocket } from '../../../shared/communication/realtime';

// One v2 socket per company and user in this tab (T015), shared by the
// conversation view and the incoming-call host. The session cookie
// authenticates it; there is never a token in the URL.

export function realtimeURL(company: string) {
  const base = new URL(import.meta.env.VITE_API_URL || '/', window.location.origin);
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  base.pathname = `${base.pathname.replace(/\/$/, '')}/api/companies/${encodeURIComponent(company)}/connect/v2/stream`;
  base.search = '';
  base.hash = '';
  return base.href;
}

/**
 * After a socket failed before hello: a plain GET of the stream URL answers
 * 404 when this server does not offer v2 (disabled or older). Any other
 * answer (426 upgrade required, 401, 503) or a network error is transient.
 */
export async function probeRealtime(company: string): Promise<'unsupported' | 'retry'> {
  const url = new URL(realtimeURL(company));
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  const response = await fetch(url.href, { credentials: 'include' });
  return response.status === 404 ? 'unsupported' : 'retry';
}

interface Shared {
  connection: RealtimeConnection;
  refs: number;
  idle?: ReturnType<typeof setTimeout>;
}

const shared = new Map<string, Shared>();
// Switching rooms releases and re-acquires within one render; keep the
// socket for a moment instead of reconnecting.
const IDLE_CLOSE_MS = 1000;

export interface RealtimeLease {
  connection: RealtimeConnection;
  release(): void;
}

/** Returns null where WebSockets are unavailable; callers then poll. */
export function acquireRealtime(company: string, user: string): RealtimeLease | null {
  if (typeof WebSocket === 'undefined' || !company || !user) return null;
  const key = company + ':' + user;
  let entry = shared.get(key);
  if (!entry || entry.connection.ended) {
    entry = {
      connection: new RealtimeConnection({
        open: () => new WebSocket(realtimeURL(company)) as unknown as RealtimeSocket,
        inbox: true,
        probe: () => probeRealtime(company),
      }),
      refs: 0,
    };
    shared.set(key, entry);
  }
  const current = entry;
  if (current.idle) clearTimeout(current.idle);
  current.idle = undefined;
  current.refs++;
  let released = false;
  return {
    connection: current.connection,
    release() {
      if (released) return;
      released = true;
      current.refs--;
      if (current.refs > 0) return;
      current.idle = setTimeout(() => {
        if (current.refs > 0) return;
        current.connection.close();
        if (shared.get(key) === current) shared.delete(key);
      }, IDLE_CLOSE_MS);
    },
  };
}

/** Closes every shared socket (sign-out and tests). */
export function resetRealtime() {
  for (const entry of shared.values()) {
    if (entry.idle) clearTimeout(entry.idle);
    entry.connection.close();
  }
  shared.clear();
}
