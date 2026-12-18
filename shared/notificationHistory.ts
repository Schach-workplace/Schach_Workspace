export type NotificationFilter = "all" | "unread";

export interface NotificationPosition {
  snapshot: string;
  cursor: string;
}

export interface NotificationPage<T> {
  items: T[];
  snapshot: string;
  nextCursor: string;
}

export function notificationHistoryPath(
  filter: NotificationFilter,
  position?: NotificationPosition,
) {
  const query = new URLSearchParams({ filter, limit: "50" });
  if (position) {
    query.set("snapshot", position.snapshot);
    query.set("cursor", position.cursor);
  }
  return `/notifications?${query}`;
}

export function unreadNotificationCount(work: unknown): number {
  const data = work as { notificationUnread?: unknown; notifications?: unknown } | null;
  if (
    typeof data?.notificationUnread === "number" &&
    Number.isSafeInteger(data.notificationUnread) &&
    data.notificationUnread >= 0
  ) return data.notificationUnread;
  if (!Array.isArray(data?.notifications)) return 0;
  return data.notifications.filter(
    (item) => item && typeof item === "object" && !item.read,
  ).length;
}
