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
  /** The call of an incoming or a missed call. A missed one has the kind "call_missed". */
  callId?: string;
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

/** The classes of an alert, the same word as `alertType` in the alert itself. */
export const ALERT_TYPES = [
  "message",
  "mention",
  "missed_call",
  "meeting_reminder",
  "meeting_invitation",
  "meeting_lobby",
  "work",
] as const;
export type AlertType = (typeof ALERT_TYPES)[number];
export const ALERT_ACTIONS = [
  "reply",
  "mark_read",
  "join",
  "details",
  "approve",
  "reject",
  "call_back",
  "message",
  "open_chat",
  "clear",
  "open",
] as const;
export type AlertAction = (typeof ALERT_ACTIONS)[number];

/** What an alert about work opens. */
export interface WorkAlertTarget {
  companyId: string;
  eventId: string;
  /** An item of the Inbox, or an update of it. */
  attentionId?: string;
  notificationId?: string;
  sourceKind?: string;
  sourceId?: string;
  taskId?: string;
  expenseId?: string;
  knowledgeId?: string;
  developmentPlanId?: string;
}

/**
 * The names and words of one alert (GET .../notifications/{event}/preview).
 * A 404 means that the alert is no longer true or not for this person: show
 * the general text of the alert, or take it away.
 */
export interface AlertPreview extends WorkAlertTarget {
  type: AlertType;
  kind: string;
  /** Without any name: for a locked phone when showDetails is false. */
  general: string;
  title: string;
  text?: string;
  /** The grammar of the text (richText.ts); messagePreview() makes it plain. */
  format?: string;
  detail?: string;
  at?: string;
  startAt?: string;
  endAt?: string;
  /** Unread messages of the chat. */
  count: number;
  showDetails: boolean;
  /** The buttons this person may use now. */
  actions: AlertAction[];
  conversationId?: string;
  conversationName?: string;
  group: boolean;
  messageId?: string;
  threadRootId?: string;
  personId?: string;
  personName?: string;
  automated: boolean;
  callId?: string;
  callKind?: string;
  meetingId?: string;
  occurrenceId?: string;
  /** Who waits to join; id and version go to the approve and the reject route of the lobby. */
  waitingName?: string;
  waitingGuest: boolean;
  waitingId?: string;
  waitingVersion?: number;
}

const enc = encodeURIComponent;
export const notificationPaths = {
  center: (company: string) => `/companies/${enc(company)}/communication/notifications`,
  summary: (company: string) => `/companies/${enc(company)}/communication/notifications/summary`,
  read: (company: string) => `/companies/${enc(company)}/communication/notifications/read`,
  dnd: (company: string) => `/companies/${enc(company)}/communication/notifications/dnd`,
  target: (company: string, event: string) =>
    `/companies/${enc(company)}/communication/notifications/${enc(event)}/target`,
  preview: (company: string, event: string) =>
    `/companies/${enc(company)}/communication/notifications/${enc(event)}/preview`,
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
export const itemReason = (item: Pick<NotificationItem, "reason" | "automated"> & { kind?: string }): string => {
  if (item.kind === "call_missed") return "Missed call";
  return item.automated ? `${reasonLabels[item.reason]} · Automated` : reasonLabels[item.reason];
};

const text = (v: unknown, max = 200): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max;

function parseItem(raw: unknown): NotificationItem | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  if (!text(v.eventId) || !text(v.conversationId) || !text(v.createdAt, 64)) return null;
  // A missed call is a call here; its kind says that it was missed.
  const reason = v.reason === "call_missed" ? "call" : v.reason;
  if (!(NOTIFICATION_REASONS as readonly unknown[]).includes(reason)) return null;
  const item: NotificationItem = {
    eventId: v.eventId,
    conversationId: v.conversationId,
    kind: typeof v.kind === "string" ? v.kind : "",
    reason: reason as NotificationReason,
    createdAt: v.createdAt,
    read: v.read === true,
  };
  if (text(v.messageId)) item.messageId = v.messageId;
  if (text(v.threadRootId)) item.threadRootId = v.threadRootId;
  if (text(v.meetingId, 80)) item.meetingId = v.meetingId;
  if (text(v.occurrenceId, 80)) item.occurrenceId = v.occurrenceId;
  if (text(v.callId, 80)) item.callId = v.callId;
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

/**
 * Defensive parse: unknown reasons and malformed items are dropped. The server
 * lists a missed call next to its incoming call; here it is one line, the missed one.
 */
export function parseNotificationCenter(raw: unknown): NotificationCenter {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const all = Array.isArray(v.items)
    ? v.items.map(parseItem).filter((item): item is NotificationItem => item !== null)
    : [];
  const missed = new Set(all.filter((item) => item.kind === "call_missed").map((item) => item.callId));
  const items = all.filter((item) => item.kind === "call_missed" || !item.callId || !missed.has(item.callId));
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

/** The target of an alert about work; null for any other answer. */
export function parseWorkTarget(raw: unknown): WorkAlertTarget | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  if (!text(v.companyId) || !text(v.eventId) || !(text(v.attentionId) || text(v.notificationId))) return null;
  const out: WorkAlertTarget = { companyId: v.companyId, eventId: v.eventId };
  for (const key of ["attentionId", "notificationId", "sourceKind", "sourceId", "taskId", "expenseId", "knowledgeId", "developmentPlanId"] as const) {
    const value = v[key];
    if (text(value)) out[key] = value;
  }
  return out;
}

/** Defensive parse: null for an alert of a class this build does not know; unknown buttons are dropped. */
export function parseAlertPreview(raw: unknown): AlertPreview | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  if (!text(v.companyId) || !text(v.eventId) || !text(v.general) || !text(v.title, 1000)) return null;
  if (!(ALERT_TYPES as readonly unknown[]).includes(v.type)) return null;
  const number = (n: unknown) => (typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : 0);
  const out: AlertPreview = {
    ...parseWorkTarget(raw),
    companyId: v.companyId,
    eventId: v.eventId,
    type: v.type as AlertType,
    kind: typeof v.kind === "string" ? v.kind : "",
    general: v.general,
    title: v.title,
    count: number(v.count),
    showDetails: v.showDetails === true,
    actions: ALERT_ACTIONS.filter((action) => Array.isArray(v.actions) && v.actions.includes(action)),
    group: v.group === true,
    automated: v.automated === true,
    waitingGuest: v.waitingGuest === true,
  };
  for (const key of ["text", "format", "detail", "at", "startAt", "endAt", "conversationId", "conversationName", "messageId", "threadRootId", "personId", "personName", "callId", "callKind", "meetingId", "occurrenceId", "waitingName", "waitingId"] as const) {
    const value = v[key];
    if (text(value, 1000)) out[key] = value;
  }
  if (number(v.waitingVersion)) out.waitingVersion = number(v.waitingVersion);
  return out;
}
