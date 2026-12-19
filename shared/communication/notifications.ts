// T026: the unified notification center, shared by web and mobile.
//
// The server decides everything (backend/platform/communication_notification_policy.go):
// which events interrupt (push), count toward the badge, and appear in the
// center. Clients only render what the authorized endpoints return and
// resolve deep links through the server again before opening anything. Items carry identifiers and a fixed reason,
// never message content.

/** The levels a person can choose for a room. */
export const NOTIFICATION_LEVELS = ["all", "mentions", "mute"] as const;
export type NotificationLevel = (typeof NOTIFICATION_LEVELS)[number];
/**
 * A room's default level: "all" for a member; "implicit" for a reader of a
 * public channel who never joined it (every message alerts, as before T026,
 * but only what concerns them counts toward the badge).
 */
export type NotificationDefaultLevel = NotificationLevel | "implicit";

export const NOTIFICATION_REASONS = [
  "mention",
  "mention_all",
  "thread_reply",
  "direct",
  "message",
  "call",
  // T036: a reminder of a meeting occurrence the person is invited to.
  "meeting_reminder",
  "meeting_invitation",
  // T038: someone waits in the lobby of a meeting the person hosts.
  "meeting_lobby",
] as const;
export type NotificationReason = (typeof NOTIFICATION_REASONS)[number];

export interface NotificationItem {
  eventId: string;
  conversationId: string;
  kind: string;
  reason: NotificationReason;
  messageId?: string;
  threadRootId?: string;
  /** A meeting invitation, reminder or lobby notice names its meeting and occurrence. */
  meetingId?: string;
  occurrenceId?: string;
  /** T050: a workflow posted the message. */
  automated?: boolean;
  createdAt: string;
  read: boolean;
}
export interface NotificationSummary {
  /** Unread notifications in this company. */
  badge: number;
  mentions: number;
  /** The app icon badge: the user's total across all their companies. */
  total: number;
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
  level: NotificationDefaultLevel;
  default: NotificationDefaultLevel;
  explicit: boolean;
}
/** A resolved, re-authorized deep link (GET .../notifications/{event}/target). */
export interface NotificationTarget {
  companyId: string;
  conversationId: string;
  eventId: string;
  messageId?: string;
  threadRootId?: string;
  meetingId?: string;
  occurrenceId?: string;
  kind?: string;
}

const enc = encodeURIComponent;
export const notificationPaths = {
  center: (company: string) => `/companies/${enc(company)}/communication/notifications`,
  summary: (company: string) => `/companies/${enc(company)}/communication/notifications/summary`,
  read: (company: string) => `/companies/${enc(company)}/communication/notifications/read`,
  dnd: (company: string) => `/companies/${enc(company)}/communication/notifications/dnd`,
  target: (company: string, event: string) =>
    `/companies/${enc(company)}/communication/notifications/${enc(event)}/target`,
  receipt: (company: string, event: string) =>
    `/companies/${enc(company)}/communication/notifications/${enc(event)}/receipt`,
  room: (company: string, conversation: string) =>
    `/companies/${enc(company)}/conversations/${enc(conversation)}/notifications`,
  webPush: () => `/communication/web-push`,
};

export const levelLabels: Record<NotificationDefaultLevel, string> = {
  all: "All messages",
  implicit: "All messages alert; only mentions count",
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
  meeting_reminder: "Meeting reminder",
  meeting_invitation: "Meeting invitation",
  meeting_lobby: "Waiting in your meeting lobby",
};

/** The reason to show for one item; an automated message always says so. */
export const itemReason = (item: Pick<NotificationItem, "reason" | "automated">): string =>
  item.automated ? `${reasonLabels[item.reason]} · Automated` : reasonLabels[item.reason];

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
  if (text(v.meetingId, 80)) item.meetingId = v.meetingId;
  if (text(v.occurrenceId, 80)) item.occurrenceId = v.occurrenceId;
  if (v.automated === true) item.automated = true;
  return item;
}

export function parseSummary(raw: unknown): NotificationSummary {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  return {
    badge: count(v.badge),
    mentions: count(v.mentions),
    total: count(v.total),
    ...(v.capped === true ? { capped: true } : {}),
  };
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
  const level = (x: unknown): NotificationDefaultLevel =>
    x === "implicit" || (NOTIFICATION_LEVELS as readonly unknown[]).includes(x)
      ? (x as NotificationDefaultLevel)
      : "all";
  return { level: level(v.level), default: level(v.default), explicit: v.explicit === true };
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
  if (text(v.meetingId, 80)) out.meetingId = v.meetingId;
  if (text(v.occurrenceId, 80)) out.occurrenceId = v.occurrenceId;
  if (v.kind === "meeting_lobby") out.kind = v.kind;
  return out;
}
