import { webEnv } from '@/webEnv';
import { RealtimeConnection, type RealtimeSocket } from '../../../shared/communication/realtime';
import { webClient } from '../data/clientInfo';
import { ApiError } from '../data/api';
import { communicationRequest } from './api';
import { ActivityMonitor } from '../../../shared/communication/presence';

// One v2 socket per company and user in this tab (T015), shared by the
// conversation view and the incoming-call host. The session cookie
// authenticates it; there is never a token in the URL.

export function realtimeURL(company: string) {
  const base = new URL(webEnv.VITE_API_URL || '/', window.location.origin);
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  base.pathname = `${base.pathname.replace(/\/$/, '')}/api/companies/${encodeURIComponent(company)}/connect/v2/stream`;
  // T056: a browser cannot set WebSocket headers; version only, no token.
  base.search = '?' + new URLSearchParams({ client: webClient }).toString();
  base.hash = '';
  return base.href;
}

/**
 * After an attempt failed before its hello: a plain GET of the stream URL answers
 * 404 when this server does not offer v2 (disabled or older). Any other
 * answer (426 upgrade required, 401, 503) or a network error is transient.
 */
export async function probeRealtime(company: string): Promise<'unsupported' | 'retry'> {
  const url = new URL(realtimeURL(company));
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  const response = await fetch(url.href, { credentials: 'include' });
  return response.status === 404 ? 'unsupported' : 'retry';
}

// Negotiate once per shared lease group. Older servers may omit release,
// in which case the normal upgrade + probe remains authoritative.
async function gatewayAvailable(company: string) {
  try {
    const { release } = await communicationRequest<{
      release?: { enabled?: boolean; realtimeV2?: boolean };
    }>(company, '/connect/v2/capabilities?client=' + encodeURIComponent(webClient), {
      signal: AbortSignal.timeout(5000),
    });
    return release?.enabled !== false && release?.realtimeV2 !== false;
  } catch (error) {
    // The API client handles hard denials. A transient negotiation failure
    // cannot establish that the gateway is unavailable.
    return !(error instanceof ApiError && [401, 403].includes(error.status));
  }
}

interface Shared {
  connection: RealtimeConnection;
  refs: number;
  idle?: ReturnType<typeof setTimeout>;
  stopActivity: () => void;
}

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'focus'] as const;

/**
 * T025: the tab's presence on its socket: active on input, idle (shown as
 * away) after 5 minutes without input. The server shows the person online if
 * any of their devices is active.
 */
function followActivity(connection: RealtimeConnection): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  const monitor = new ActivityMonitor((activity) => connection.setPresence({ activity }));
  const input = () => monitor.input();
  const visibility = () => {
    if (document.visibilityState === 'visible') monitor.input();
  };
  for (const name of ACTIVITY_EVENTS) window.addEventListener(name, input, { passive: true });
  document.addEventListener('visibilitychange', visibility);
  return () => {
    for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, input);
    document.removeEventListener('visibilitychange', visibility);
    monitor.dispose();
  };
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
    const connection = new RealtimeConnection({
      available: () => gatewayAvailable(company),
      open: () => new WebSocket(realtimeURL(company)) as unknown as RealtimeSocket,
      inbox: true,
      probe: () => probeRealtime(company),
    });
    entry = { connection, refs: 0, stopActivity: followActivity(connection) };
    if (dndByScope.get(key)) connection.setDnd(true);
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
        current.stopActivity();
        current.connection.close();
        if (shared.get(key) === current) shared.delete(key);
      }, IDLE_CLOSE_MS);
    },
  };
}

// T026: the user's DND per company and user, applied to the shared socket.
const dndByScope = new Map<string, boolean>();

/** Projects the server-held DND setting into this tab's presence. */
export function setRealtimeDnd(company: string, user: string, dnd: boolean) {
  if (!company || !user) return;
  const key = company + ':' + user;
  dndByScope.set(key, dnd);
  shared.get(key)?.connection.setDnd(dnd);
}

/** Closes every shared socket (sign-out and tests). */
export function resetRealtime() {
  dndByScope.clear();
  for (const entry of shared.values()) {
    if (entry.idle) clearTimeout(entry.idle);
    entry.stopActivity();
    entry.connection.close();
  }
  shared.clear();
}
