// T026: the unified notification center, shared by web and mobile.
//
// The server decides everything (backend/platform/communication_notification_policy.go):
// which events interrupt (push), count toward the badge, and appear in the
// center. Clients only render what the authorized endpoints return, keep a
// per-scope copy of the badge, and resolve deep links through the server
// again before opening anything. Items carry identifiers and a fixed reason,
// never message content.

export const NOTIFICATION_LEVELS = ["all", "mentions", "mute"] as const;
export type NotificationLevel = (typeof NOTIFICATION_LEVELS)[number];

export const NOTIFICATION_REASONS = [
  "mention",
  "mention_all",
  "thread_reply",
  "direct",
  "message",
  "call",
] as const;
export type NotificationReason = (typeof NOTIFICATION_REASONS)[number];

export interface NotificationItem {
  eventId: string;
  conversationId: string;
  kind: string;
  reason: NotificationReason;
  messageId?: string;
  threadRootId?: string;
  createdAt: string;
  read: boolean;
}
export interface NotificationSummary {
  badge: number;
  mentions: number;
  capped?: boolean;
}
export interface DndState {
  enabled: boolean;
  until?: string;
  active: boolean;
}
export interface NotificationCenter {
  items: NotificationItem[];
  summary: NotificationSummary;
  dnd: DndState;
}
export interface RoomNotificationLevel {
  level: NotificationLevel;
  default: NotificationLevel;
  explicit: boolean;
}
/** A resolved, re-authorized deep link (GET .../notifications/{event}/target). */
export interface NotificationTarget {
  companyId: string;
  conversationId: string;
  eventId: string;
  messageId?: string;
  threadRootId?: string;
}

const enc = encodeURIComponent;
export const notificationPaths = {
  center: (company: string) => `/companies/${enc(company)}/communication/notifications`,
  summary: (company: string) => `/companies/${enc(company)}/communication/notifications/summary`,
  read: (company: string) => `/companies/${enc(company)}/communication/notifications/read`,
  settings: (company: string) => `/companies/${enc(company)}/communication/notifications/settings`,
  dnd: (company: string) => `/companies/${enc(company)}/communication/notifications/dnd`,
  target: (company: string, event: string) =>
    `/companies/${enc(company)}/communication/notifications/${enc(event)}/target`,
  receipt: (company: string, event: string) =>
    `/companies/${enc(company)}/communication/notifications/${enc(event)}/receipt`,
  delivery: (company: string, event: string) =>
    `/companies/${enc(company)}/communication/notifications/${enc(event)}/delivery`,
  room: (company: string, conversation: string) =>
    `/companies/${enc(company)}/conversations/${enc(conversation)}/notifications`,
  webPush: () => `/communication/web-push`,
};

export const levelLabels: Record<NotificationLevel, string> = {
  all: "All messages",
  mentions: "Mentions and followed threads",
  mute: "Muted (personal mentions only)",
};
export const reasonLabels: Record<NotificationReason, string> = {
  mention: "Mentioned you",
  mention_all: "Mentioned everyone",
  thread_reply: "Replied in a thread you follow",
  direct: "Sent you a direct message",
  message: "New message",
  call: "Called",
};

const text = (v: unknown, max = 200): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max;

function parseItem(raw: unknown): NotificationItem | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  if (!text(v.eventId) || !text(v.conversationId) || !text(v.createdAt, 64)) return null;
  if (!(NOTIFICATION_REASONS as readonly unknown[]).includes(v.reason)) return null;
  const item: NotificationItem = {
    eventId: v.eventId,
    conversationId: v.conversationId,
    kind: typeof v.kind === "string" ? v.kind : "",
    reason: v.reason as NotificationReason,
    createdAt: v.createdAt,
    read: v.read === true,
  };
  if (text(v.messageId)) item.messageId = v.messageId;
  if (text(v.threadRootId)) item.threadRootId = v.threadRootId;
  return item;
}

export function parseSummary(raw: unknown): NotificationSummary {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  return { badge: count(v.badge), mentions: count(v.mentions), ...(v.capped === true ? { capped: true } : {}) };
}

export function parseDnd(raw: unknown): DndState {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    enabled: v.enabled === true,
    active: v.active === true,
    ...(text(v.until, 64) ? { until: v.until } : {}),
  };
}

/** Defensive parse: unknown reasons and malformed items are dropped. */
export function parseNotificationCenter(raw: unknown): NotificationCenter {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const items = Array.isArray(v.items)
    ? v.items.map(parseItem).filter((item): item is NotificationItem => item !== null)
    : [];
  return { items, summary: parseSummary(v.summary), dnd: parseDnd(v.dnd) };
}

export function parseRoomLevel(raw: unknown): RoomNotificationLevel {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const level = (x: unknown): NotificationLevel =>
    (NOTIFICATION_LEVELS as readonly unknown[]).includes(x) ? (x as NotificationLevel) : "all";
  return { level: level(v.level), default: level(v.default), explicit: v.explicit === true };
}

/**
 * Whether DND is in force now. The server's `active` is authoritative when
 * fresh; `until` lets a client end a timed DND on time without a refetch.
 */
export function isDndActive(dnd: DndState, now: number = Date.now()): boolean {
  if (!dnd.enabled) return false;
  if (!dnd.until) return true;
  const end = Date.parse(dnd.until);
  return Number.isNaN(end) || now < end;
}

/** Badge text: "" for none, "99+" above 99. */
export function badgeText(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "";
  return count > 99 ? "99+" : String(Math.floor(count));
}

/** A DND end time `minutes` from now (RFC 3339, whole seconds). */
export function dndUntil(minutes: number, now: number = Date.now()): string {
  return new Date(Math.floor((now + minutes * 60_000) / 1000) * 1000).toISOString().replace(".000Z", "Z");
}

export function parseTarget(raw: unknown): NotificationTarget | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  if (!text(v.companyId) || !text(v.conversationId) || !text(v.eventId)) return null;
  const out: NotificationTarget = { companyId: v.companyId, conversationId: v.conversationId, eventId: v.eventId };
  if (text(v.messageId)) out.messageId = v.messageId;
  if (text(v.threadRootId)) out.threadRootId = v.threadRootId;
  return out;
}

/**
 * The opaque fields of a push hint (native data or decrypted Web Push
 * payload). Anything else in the payload is ignored; nothing in it authorizes.
 */
export interface PushHintIds {
  eventId: string;
  companyId: string;
  conversationId?: string;
  attentionId?: string;
  callId?: string;
  deviceId?: string;
}
export function parsePushHint(raw: unknown): PushHintIds | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  if (!text(v.eventId, 100) || !text(v.companyId, 100)) return null;
  const out: PushHintIds = { eventId: v.eventId, companyId: v.companyId };
  for (const key of ["conversationId", "attentionId", "callId", "deviceId"] as const)
    if (text(v[key], 100)) out[key] = v[key] as string;
  return out;
}

/** The web hash route a notification click opens; Connect resolves it again. */
export function notificationHash(hint: PushHintIds): string {
  if (hint.attentionId) return "#inbox";
  const params = new URLSearchParams({ company: hint.companyId, notification: hint.eventId });
  return "#connect?" + params.toString();
}

// The badge of the current scope, kept so a badge can be shown before the
// next refresh. It is scoped by server, company and user and is cleared by
// every scope reset (registered in scopeStores.ts as "notifications").
interface BadgeScope {
  serverOrigin: string;
  companyId: string;
  userId: string;
}
const badges = new Map<string, NotificationSummary>();
const badgeKey = (s: BadgeScope) => [s.serverOrigin, s.companyId, s.userId].join("\u0000");
const listeners = new Set<() => void>();

export function rememberBadge(scope: BadgeScope, summary: NotificationSummary) {
  badges.set(badgeKey(scope), summary);
  for (const listener of listeners) listener();
}
export function recallBadge(scope: BadgeScope): NotificationSummary | undefined {
  return badges.get(badgeKey(scope));
}
export function onBadgeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function badgeCacheSize(): number {
  return badges.size;
}
export function clearAllNotifications() {
  badges.clear();
  for (const listener of listeners) listener();
}
