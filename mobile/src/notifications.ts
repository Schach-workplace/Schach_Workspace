// T026 on mobile: the unified notification center of the signed-in user in
// one company. The server's policy decides what appears and what counts; this
// module mirrors the badge to the app icon and DND into presence.
import { useCallback, useEffect, useRef, useState } from "react";
import { client } from "./client";
import { setRealtimeDnd } from "./realtime";
import { applyAppBadge } from "./appBadge";
import {
  notificationPaths,
  parseDnd,
  parseNotificationCenter,
  parseRoomLevel,
  parseTarget,
  rememberBadge,
  type DndState,
  type NotificationCenter,
  type NotificationLevel,
  type NotificationTarget,
  type RoomNotificationLevel,
} from "../../shared/communication/notifications";

type Listener = () => void;
const changeListeners = new Set<Listener>();
/** Tells every mounted center to refresh (after a read, level or DND change). */
export function notificationsChanged() {
  for (const listener of [...changeListeners]) listener();
}

export async function loadNotificationCenter(company: string) {
  return parseNotificationCenter(await client.request<unknown>(notificationPaths.center(company)));
}
export async function setDnd(company: string, enabled: boolean, until?: string): Promise<DndState> {
  const result = await client.request<{ dnd: unknown }>(
    notificationPaths.dnd(company),
    "PUT",
    until ? { enabled, until } : { enabled },
  );
  notificationsChanged();
  return parseDnd(result.dnd);
}
export async function markNotificationsRead(company: string, eventIds?: string[]) {
  await client.request(notificationPaths.read(company), "POST", eventIds ? { eventIds } : { all: true });
  notificationsChanged();
}
export async function loadRoomLevel(company: string, conversation: string) {
  return parseRoomLevel(await client.request<unknown>(notificationPaths.room(company, conversation)));
}
export async function saveRoomLevel(
  company: string,
  conversation: string,
  level: NotificationLevel | "default",
): Promise<RoomNotificationLevel> {
  const result = parseRoomLevel(
    await client.request<unknown>(notificationPaths.room(company, conversation), "PUT", { level }),
  );
  notificationsChanged();
  return result;
}
/** Resolves a notification for this session; null when it no longer opens. */
export async function resolveNotificationTarget(
  company: string,
  event: string,
): Promise<NotificationTarget | null> {
  try {
    return parseTarget(await client.request<unknown>(notificationPaths.target(company, event)));
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null;
    throw e;
  }
}
/** Reports "displayed" or "opened" for this device (T026.04); best effort. */
export function reportNotificationReceipt(
  company: string,
  event: string,
  deviceId: string,
  state: "displayed" | "opened",
) {
  if (!company || !event || !deviceId) return Promise.resolve();
  return client
    .request(notificationPaths.receipt(company, event), "POST", { deviceId, state })
    .then(() => undefined)
    .catch(() => undefined);
}

const REFRESH_MS = 30_000;

/**
 * The center of the signed-in user in `company`. `enabled` is the workspace's
 * foreground state, so returning to the app reloads it.
 */
export function useNotificationCenter(company: string, userId: string, enabled: boolean) {
  const [center, setCenter] = useState<NotificationCenter | null>(null);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!enabled || !company || !userId) return;
    const current = ++generation.current;
    try {
      const next = await loadNotificationCenter(company);
      if (current !== generation.current) return;
      setCenter(next);
      setError("");
      rememberBadge({ serverOrigin: client.endpoint, companyId: company, userId }, next.summary);
      applyAppBadge(next.summary.badge);
      setRealtimeDnd(company, next.dnd.active);
    } catch (e) {
      if (current === generation.current) setError((e as Error).message);
    }
  }, [company, userId, enabled]);
  useEffect(() => {
    setCenter(null);
    setError("");
    if (!enabled || !company || !userId) return;
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    const changed = () => void refresh();
    changeListeners.add(changed);
    return () => {
      generation.current++;
      clearInterval(timer);
      changeListeners.delete(changed);
    };
  }, [company, userId, enabled, refresh]);
  return { center, error, refresh };
}
