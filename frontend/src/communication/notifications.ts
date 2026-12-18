// T026: the web client of the unified notification center. Every read goes
// through the authorized notification endpoints; the server's policy decides
// what appears and what counts. This module adds the browser pieces: the app
// badge, the DND projection into presence and Web Push registration.
import { useCallback, useEffect, useRef, useState } from 'react';
import { request } from '../data/api';
import {
  notificationPaths,
  parseDnd,
  parseNotificationCenter,
  parseRoomLevel,
  parseSummary,
  parseTarget,
  type DndState,
  type NotificationCenter,
  type NotificationLevel,
  type NotificationSummary,
  type NotificationTarget,
  type RoomNotificationLevel,
} from '../../../shared/communication/notifications';
import { acquireRealtime, setRealtimeDnd } from './realtime';
import { registerWebDevice } from './webDevice';

export const NOTIFICATIONS_CHANGED = 'schach-notifications-changed';
/** Tells every mounted center to refresh (after a read, a level or DND change). */
export function notificationsChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
}

export async function loadNotificationCenter(company: string, signal?: AbortSignal) {
  return parseNotificationCenter(await request<unknown>(notificationPaths.center(company), { signal }));
}
export async function setDnd(company: string, enabled: boolean, until?: string): Promise<DndState> {
  const result = await request<{ dnd: unknown }>(notificationPaths.dnd(company), {
    method: 'PUT',
    body: until ? { enabled, until } : { enabled },
  });
  notificationsChanged();
  return parseDnd(result.dnd);
}
export async function markNotificationsRead(company: string, eventIds?: string[]) {
  await request(notificationPaths.read(company), {
    method: 'POST',
    body: eventIds ? { eventIds } : { all: true },
  });
  notificationsChanged();
}
export async function loadRoomLevel(company: string, conversation: string) {
  return parseRoomLevel(await request<unknown>(notificationPaths.room(company, conversation)));
}
export async function saveRoomLevel(
  company: string,
  conversation: string,
  level: NotificationLevel | 'default',
): Promise<RoomNotificationLevel> {
  const result = parseRoomLevel(
    await request<unknown>(notificationPaths.room(company, conversation), {
      method: 'PUT',
      body: { level },
    }),
  );
  notificationsChanged();
  return result;
}
/** Resolves a deep link for this session; null when it no longer opens. */
export async function resolveNotificationTarget(
  company: string,
  event: string,
): Promise<NotificationTarget | null> {
  try {
    return parseTarget(await request<unknown>(notificationPaths.target(company, event)));
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null;
    throw e;
  }
}

/** Sets or clears the installed app's badge where the browser supports it. */
export function applyAppBadge(count: number) {
  const nav = (typeof navigator === 'undefined' ? undefined : navigator) as
    | (Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> })
    | undefined;
  if (!nav) return;
  if (count > 0) void nav.setAppBadge?.(count)?.catch(() => {});
  else void nav.clearAppBadge?.()?.catch(() => {});
}

const REFRESH_MS = 30_000;

/**
 * The signed-in user's notification data. The shell loads only the summary
 * outside Connect, and Connect uses the same authorized snapshot for its
 * notification center. The app badge uses the total across companies.
 */
export function useNotificationCenter(
  company: string,
  userId: string,
  enabled: boolean,
  summaryOnly = false,
  accessEpoch?: number,
) {
  const scope = `${company}:${userId}:${accessEpoch ?? ''}`;
  const [snapshot, setSnapshot] = useState<{
    scope: string;
    center: NotificationCenter | null;
    summary: NotificationSummary | null;
    error: string;
  } | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!enabled || !company || !userId) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const current = ++generation.current;
    try {
      const center = summaryOnly ? null : await loadNotificationCenter(company);
      const summary = center?.summary ?? parseSummary(await request<unknown>(notificationPaths.summary(company)));
      if (current !== generation.current) return;
      setSnapshot({ scope, center, summary, error: '' });
      applyAppBadge(summary.total);
      if (center) setRealtimeDnd(company, userId, center.dnd.active);
    } catch (e) {
      if (current === generation.current) setSnapshot({ scope, center: null, summary: null, error: (e as Error).message });
    }
  }, [company, userId, enabled, scope, summaryOnly]);
  useEffect(() => {
    if (!enabled || !company || !userId) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    const changed = () => void refresh();
    let pending: number | undefined;
    const scheduleRefresh = () => {
      if (pending !== undefined) return;
      pending = window.setTimeout(() => {
        pending = undefined;
        changed();
      }, 250);
    };
    window.addEventListener(NOTIFICATIONS_CHANGED, changed);
    window.addEventListener('focus', changed);
    document.addEventListener('visibilitychange', changed);
    const lease = acquireRealtime(company, userId);
    const off = lease?.connection.onHint((hint) => {
      if (hint.kind === 'refetch_required' || hint.kind === 'changed') scheduleRefresh();
    });
    let readRevision = lease?.connection.sync?.readRevision;
    const offSync = lease?.connection.onSync?.((sync) => {
      if (readRevision !== sync.readRevision) scheduleRefresh();
      readRevision = sync.readRevision;
    });
    const offStatus = lease?.connection.onStatus?.(() => {
      if (lease.connection.status === 'open') scheduleRefresh();
    });
    return () => {
      generation.current++;
      window.clearInterval(timer);
      window.clearTimeout(pending);
      window.removeEventListener(NOTIFICATIONS_CHANGED, changed);
      window.removeEventListener('focus', changed);
      document.removeEventListener('visibilitychange', changed);
      off?.();
      offSync?.();
      offStatus?.();
      lease?.release();
    };
  }, [company, userId, enabled, refresh]);
  const current = enabled && snapshot?.scope === scope ? snapshot : null;
  return { center: current?.center ?? null, summary: current?.summary ?? null, error: current?.error ?? '', refresh };
}

// ---- Web Push (T026.02) ----

export type WebPushSupport = 'supported' | 'insecure' | 'unsupported';

interface PushScope {
  isSecureContext?: boolean;
  navigator?: { serviceWorker?: unknown };
  PushManager?: unknown;
  Notification?: unknown;
}
export function webPushSupport(scope: PushScope = globalThis as PushScope): WebPushSupport {
  if (scope.isSecureContext === false) return 'insecure';
  return scope.navigator?.serviceWorker && scope.PushManager && scope.Notification
    ? 'supported'
    : 'unsupported';
}

export function base64UrlBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// The user whose Web Push subscription this browser currently holds.
let webPushOwner = '';
export function webPushOwnerForTest() {
  return webPushOwner;
}
export function markWebPushOwnerForTest(userId: string) {
  webPushOwner = userId;
}

async function currentRegistration(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration)
    throw new Error('Browser notifications need the installed Workspace app. Reload the page and try again.');
  return registration;
}

/**
 * Asks for permission, subscribes with the server's application key and
 * registers the subscription for this browser device.
 */
export async function enableBrowserNotifications(userId: string) {
  const support = webPushSupport();
  if (support === 'insecure') throw new Error('Browser notifications need the secure https:// address of Workspace.');
  if (support === 'unsupported') throw new Error('This browser cannot show Workspace notifications.');
  const config = await request<{ enabled?: boolean; publicKey?: string }>(notificationPaths.webPush());
  if (!config.enabled || !config.publicKey)
    throw new Error('Browser notifications are not set up on this server. Ask your workspace operator.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted')
    throw new Error('Notifications are blocked for Workspace. Allow them in your browser settings.');
  const registration = await currentRegistration();
  const key = base64UrlBytes(config.publicKey);
  let subscription = await registration.pushManager.getSubscription();
  const current = subscription?.options.applicationServerKey;
  if (subscription && current && !sameBytes(new Uint8Array(current), key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key as BufferSource,
  });
  await registerWebDevice(userId, { pushProvider: 'webpush', pushToken: JSON.stringify(subscription) });
  webPushOwner = userId;
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Unsubscribes this browser and clears the registration on the server. */
export async function disableBrowserNotifications(userId: string) {
  webPushOwner = '';
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    await (await registration?.pushManager.getSubscription())?.unsubscribe();
  } finally {
    await registerWebDevice(userId, { pushProvider: '', pushToken: '' });
  }
}

/** Whether this browser has permission and a usable subscription. Rebind a
 * pre-existing subscription to the current signed-in session if requested. */
export async function browserNotificationsOn(userId?: string): Promise<boolean> {
  if (webPushSupport() !== 'supported') return false;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription || Notification.permission !== 'granted') return false;
    if (userId) {
      const config = await request<{ enabled?: boolean; publicKey?: string }>(notificationPaths.webPush());
      if (!config.enabled || !config.publicKey) return false;
      const current = subscription.options.applicationServerKey;
      if (current && !sameBytes(new Uint8Array(current), base64UrlBytes(config.publicKey))) return false;
      await registerWebDevice(userId, { pushProvider: 'webpush', pushToken: JSON.stringify(subscription) });
      webPushOwner = userId;
    }
    return true;
  } catch {
    return false;
  }
}

/** Demonstrates native browser alert rendering without creating a work event. */
export async function showBrowserTestNotification(kind: 'chat' | 'inbox') {
  if (webPushSupport() !== 'supported' || Notification.permission !== 'granted') {
    throw new Error('Allow notifications for Workspace before testing alerts.');
  }
  const registration = await currentRegistration();
  await registration.showNotification(kind === 'chat' ? 'Test — New chat message' : 'Test — Task assigned', {
    body: 'Open Workspace for details.',
    icon: new URL('icons/icon-192.png', registration.scope).href,
    tag: `workspace-test-${kind}`,
  });
}

/**
 * On a shared browser the next person must never receive the previous
 * person's hints: sign-out unsubscribes whatever subscription this browser
 * holds, including one made before a reload (nothing in memory is needed).
 * The subscription is per browser and user, not per company, so scope.ts
 * keeps it on a company switch or a denial (the server authorizes every hint
 * per company anyway). Resolves when the unsubscribe has finished.
 */
export function forgetWebPush(): Promise<void> {
  webPushOwner = '';
  applyAppBadge(0);
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return Promise.resolve();
  return navigator.serviceWorker
    .getRegistration()
    .then((registration) => registration?.pushManager.getSubscription())
    .then((subscription) => subscription?.unsubscribe())
    .then(
      () => undefined,
      () => undefined,
    );
}
