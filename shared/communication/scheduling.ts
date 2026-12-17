// Connect 2.0 T027: scheduled send and safe forwarding, shared by web and
// mobile. The server is the authority: it resolves the local time in the
// IANA zone again, re-authorizes the sender at the instant and projects each
// forward's source reference per reader. These helpers only prepare requests
// and explain answers.

import { automatedLabel, type MessageAutomation } from "./attribution";
import { EXTERNAL_CHANNEL_BADGE, externalAuthorName, type ExternalAuthor } from "./externalChannels";

export type ScheduledStatus = "scheduled" | "sent" | "cancelled" | "failed";

export interface ScheduledMessage {
  id: string;
  conversationId: string;
  clientMessageId: string;
  body: string;
  format?: string;
  mentionIds: string[] | null;
  mentionAll: boolean;
  replyToId: string;
  /** The UTC instant (RFC 3339). */
  sendAt: string;
  /** The IANA zone the sender chose. */
  timeZone: string;
  /** The wall time in that zone, YYYY-MM-DDTHH:MM. */
  localTime: string;
  status: ScheduledStatus;
  version: number;
  failureReason?: string;
  messageId?: string;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
  /**
   * Only in the sender's list: false when the sender can no longer open the
   * room. The row then carries nothing of the room beyond their own text.
   */
  roomAccessible?: boolean;
}

/** The source reference of a forwarded copy, as this reader may see it. */
export interface MessageForward {
  accessible: boolean;
  conversationId?: string;
  messageId?: string;
  senderId?: string;
  createdAt?: string;
  omittedAttachments?: number;
  /** T050: a workflow wrote the words; sent to every reader of the copy. */
  automated?: boolean;
  /** T050: which workflow (only while the source is accessible). */
  automation?: MessageAutomation;
  /** T052: the source's author is an external guest. */
  external?: ExternalAuthor;
}

export interface ForwardPreview {
  allowed: boolean;
  /** Why not, when allowed is false. */
  reason?: "forwarding_not_allowed" | "cannot_post";
  omittedAttachments: number;
  /** "company": every company member can follow the reference; "members": only people who can read the source. */
  sourceVisibility: "company" | "members";
  /** T052: people outside the company can read the destination. */
  destinationExternal?: boolean;
  body: string;
  format?: string;
}

// --- Paths (relative to /companies/{cid}) ---------------------------------

const enc = encodeURIComponent;
export const scheduledListPath = (conversationId?: string) =>
  "/connect/v2/scheduled-messages" + (conversationId ? `?conversationId=${enc(conversationId)}` : "");
export const scheduledCreatePath = (conversationId: string) => `/conversations/${enc(conversationId)}/scheduled-messages`;
export const scheduledEditPath = (conversationId: string, id: string) =>
  `/conversations/${enc(conversationId)}/scheduled-messages/${enc(id)}`;
export const scheduledCancelPath = (id: string) => `/connect/v2/scheduled-messages/${enc(id)}/cancel`;
export const scheduledDismissPath = (id: string) => `/connect/v2/scheduled-messages/${enc(id)}/dismiss`;
export const forwardPath = (destinationId: string) => `/conversations/${enc(destinationId)}/forwards`;
export const forwardPreviewPath = (destinationId: string, sourceConversationId: string, sourceMessageId: string) =>
  `/conversations/${enc(destinationId)}/forwards/preview?sourceConversationId=${enc(sourceConversationId)}&sourceMessageId=${enc(sourceMessageId)}`;

// --- Time zones -------------------------------------------------------------

/** The device's IANA zone, or UTC when the runtime cannot tell. */
export function deviceTimeZone(): string {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone && isTimeZone(zone) ? zone : "UTC";
  } catch {
    return "UTC";
  }
}

export function isTimeZone(zone: string): boolean {
  if (!zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function wallFormatter(zone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

function wallTime(instant: number, formatter: Intl.DateTimeFormat): string {
  const parts = formatter.formatToParts(instant);
  const get = (kind: string) => parts.find((part) => part.type === kind)?.value ?? "";
  // Some runtimes print midnight as 24 even with h23.
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}

/** The wall time ("YYYY-MM-DDTHH:MM") of an instant in zone. */
export function localTimeIn(instant: string | number | Date, zone: string): string {
  return wallTime(new Date(instant).getTime(), wallFormatter(zone));
}

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/**
 * Every UTC instant whose wall time in zone is local, the same rule as the
 * server: none in a DST gap, two in a repeated hour.
 */
export function scheduleCandidates(local: string, zone: string): string[] {
  if (!LOCAL.test(local) || !isTimeZone(zone)) return [];
  const anchor = Date.parse(local + ":00Z");
  if (!Number.isFinite(anchor)) return [];
  const formatter = wallFormatter(zone);
  const out: string[] = [];
  for (let minutes = -15 * 60; minutes <= 15 * 60; minutes += 15) {
    const instant = anchor + minutes * 60000;
    if (wallTime(instant, formatter) === local) out.push(new Date(instant).toISOString());
  }
  return out;
}

export interface ScheduleChoice {
  /** The instant to send, when the choice is complete. */
  sendAt?: string;
  /** Both instants of a repeated local hour; the user picks one. */
  candidates: string[];
  problem?: string;
}

export const SCHEDULE_MIN_LEAD_MS = 60_000;
export const SCHEDULE_MAX_LEAD_MS = 366 * 24 * 3600_000;

/** Resolves the picker's local time in zone; fold picks a repeated hour. */
export function resolveSchedule(local: string, zone: string, now: number, fold = ""): ScheduleChoice {
  if (!isTimeZone(zone)) return { candidates: [], problem: "Choose a time zone." };
  if (!LOCAL.test(local)) return { candidates: [], problem: "Choose a date and a time." };
  const candidates = scheduleCandidates(local, zone);
  if (candidates.length === 0)
    return { candidates, problem: "That time does not exist in this time zone (the clocks skip it). Choose another time." };
  const sendAt = candidates.length === 1 ? candidates[0] : candidates.includes(fold) ? fold : undefined;
  if (!sendAt) return { candidates, problem: "That time happens twice in this time zone. Choose which one." };
  const at = Date.parse(sendAt);
  if (at < now + SCHEDULE_MIN_LEAD_MS) return { candidates, problem: "Pick a time at least one minute from now." };
  if (at > now + SCHEDULE_MAX_LEAD_MS) return { candidates, problem: "Pick a time within the next year." };
  return { candidates, sendAt };
}

/** A sensible first suggestion: the next full hour at least 30 minutes away. */
export function defaultScheduleLocal(now: number, zone: string): string {
  const hour = 3600_000;
  const next = Math.ceil((now + 30 * 60_000) / hour) * hour;
  return localTimeIn(next, isTimeZone(zone) ? zone : "UTC");
}

/** The zone's UTC offset at instant, e.g. "GMT+5:30". */
export function zoneOffset(instant: string | number, zone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(
      new Date(instant),
    );
    return parts.find((p) => p.type === "timeZoneName")?.value ?? zone;
  } catch {
    return zone;
  }
}

/**
 * "Mon 21 Dec, 09:00 Asia/Kolkata (GMT+5:30)". The zone is always named: a
 * schedule is read in the zone it was set in.
 */
export function describeScheduleTime(instant: string, zone: string, locale?: string): string {
  try {
    const text = new Intl.DateTimeFormat(locale ?? "en-GB", {
      timeZone: zone,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(instant));
    return `${text} ${zone} (${zoneOffset(instant, zone)})`;
  } catch {
    return `${instant} UTC`;
  }
}

// --- Requests ---------------------------------------------------------------

export interface ScheduleDraft {
  clientMessageId: string;
  body: string;
  format?: string;
  mentionIds?: string[];
  mentionAll?: boolean;
  replyToId?: string;
}

/** The create request. sendAt is sent only to pick one instant of a repeated hour. */
export function scheduleRequest(draft: ScheduleDraft, local: string, zone: string, choice: ScheduleChoice) {
  return {
    clientMessageId: draft.clientMessageId,
    body: draft.body,
    ...(draft.format ? { format: draft.format } : {}),
    mentionIds: draft.mentionIds ?? [],
    mentionAll: draft.mentionAll ?? false,
    replyToId: draft.replyToId ?? "",
    localTime: local,
    timeZone: zone,
    ...(choice.candidates.length > 1 && choice.sendAt ? { sendAt: choice.sendAt } : {}),
  };
}

/** An edit of the time (and optionally the text) of a pending schedule. */
export function scheduleEditRequest(
  row: ScheduledMessage,
  change: { body?: string; local?: string; zone?: string; choice?: ScheduleChoice },
) {
  const out: Record<string, unknown> = { expectedVersion: row.version };
  if (change.body !== undefined && change.body !== row.body) out.body = change.body;
  const repeated = !!change.choice?.sendAt && change.choice.candidates.length > 1;
  const wallChanged =
    change.local !== undefined && change.zone !== undefined && (change.local !== row.localTime || change.zone !== row.timeZone);
  // The same wall time in a repeated hour, but the other occurrence chosen.
  const foldChanged = repeated && Date.parse(change.choice!.sendAt!) !== Date.parse(row.sendAt);
  if (change.local !== undefined && change.zone !== undefined && (wallChanged || foldChanged)) {
    out.localTime = change.local;
    out.timeZone = change.zone;
    if (repeated) out.sendAt = change.choice!.sendAt;
  }
  return out;
}

// --- Explanations -----------------------------------------------------------

const FAILURES: Record<string, string> = {
  not_allowed: "Not sent: you could no longer post in this conversation at the scheduled time.",
  room_unavailable: "Not sent: you were no longer a member of this conversation at the scheduled time.",
  account_inactive: "Not sent: your account or company membership was not active at the scheduled time.",
  access_changed: "Not sent: your access to this conversation changed after you scheduled it. Schedule it again if it still applies.",
  reply_unavailable: "Not sent: the message it replies to is no longer available.",
  mention_unavailable: "Not sent: someone it mentions is no longer a participant.",
  rejected: "Not sent: the server no longer accepts this message as written. Copy the text and send it again.",
  external_shared:
    "Not sent: this channel was shared with someone outside the company after you wrote this. Check the text and send it again if they may read it.",
  conflict: "Not sent: another message already used this message's ID.",
  delivery_failed: "Not sent: the server could not deliver it after several attempts.",
};

export function scheduleFailureText(reason?: string): string {
  return (reason && FAILURES[reason]) || "Not sent.";
}

/** Explains a lost race or refusal from cancel/edit (409 codes). */
export function scheduleConflictText(code: string | undefined, row?: ScheduledMessage | null): string {
  if (code === "scheduled_already_sent" || row?.status === "sent") return "Already sent: the scheduled time came first.";
  if (code === "version_conflict") return "This scheduled message changed on another device. Review it and try again.";
  if (row?.status === "cancelled") return "This scheduled message was already cancelled.";
  if (row?.status === "failed") return scheduleFailureText(row.failureReason);
  return "This scheduled message is no longer pending.";
}

/** The label of a forwarded copy's source, for one reader. */
export function forwardSourceText(ref: MessageForward, sourceTitle?: string): string {
  const automated = automatedLabel((ref.accessible && ref.automation) || ref.automated);
  if (!ref.accessible) return automated ? `Forwarded from a private conversation · ${automated}` : "Forwarded from a private conversation";
  const author = ref.external ? ` · ${externalAuthorName(ref.external)}` : "";
  const source = (sourceTitle ? `Forwarded from ${sourceTitle}` : "Forwarded from another conversation") + author;
  return automated ? `${source} · ${automated}` : source;
}

export function omittedAttachmentsText(n: number | undefined): string {
  if (!n) return "";
  return n === 1 ? "1 attachment was not forwarded." : `${n} attachments were not forwarded.`;
}

/** Why a forward cannot be made, from the preview or a refused request. */
export function forwardRefusalText(reason?: string): string {
  if (reason === "forwarding_not_allowed")
    return "This conversation does not allow forwarding. Its owner can allow selected content to be shared.";
  if (reason === "cannot_post") return "You cannot post in the chosen conversation.";
  return "This message cannot be forwarded there.";
}

/** What the forward dialog says before the user confirms. */
export function forwardPreviewNotes(preview: ForwardPreview): string[] {
  const notes = ["Only this message's text is copied: not its replies, thread, mentions or edit history."];
  const omitted = omittedAttachmentsText(preview.omittedAttachments);
  if (omitted) notes.push(omitted.replace("was not", "will not be").replace("were not", "will not be"));
  notes.push(
    preview.sourceVisibility === "company"
      ? "Everyone in the destination can open the original."
      : "People in the destination who cannot read the original see “Forwarded from a private conversation”.",
  );
  return notes;
}

/**
 * T052: forwarding into a channel that people outside the company can read
 * needs the sender's explicit yes. The room list, the server's preview and a
 * refused send (the channel was shared a moment ago) each say so.
 */
export const EXTERNAL_FORWARD_CODE = "external_confirmation_required";
export const EXTERNAL_FORWARD_CONFIRM = "I want people outside the company to read this message";

export function forwardsOutside(
  destination: { externalShared?: boolean } | null,
  preview: ForwardPreview | null,
  refused = false,
): boolean {
  return refused || destination?.externalShared === true || preview?.destinationExternal === true;
}

/** A destination's name in the forward list, marked when outsiders read it. */
export function forwardDestinationLabel(name: string, room: { externalShared?: boolean }): string {
  return room.externalShared ? `${name} · ${EXTERNAL_CHANNEL_BADGE}` : name;
}

/** Rooms offered as forward destinations: ones the user may post in. */
/**
 * Rooms a message can be forwarded to, the same on web and mobile: never the
 * source room itself, nor rooms that cannot take a post right now. (The
 * server decides again.)
 */
export function forwardDestinations<T extends { id: string; archived?: boolean; postingBlocked?: boolean; permissions?: { post?: boolean } }>(
  rooms: readonly T[],
  sourceConversationId: string,
): T[] {
  return rooms.filter(
    (room) => room.id !== sourceConversationId && !room.archived && !room.postingBlocked && room.permissions?.post !== false,
  );
}

// --- The sender's pending schedules (scope-reset store) ---------------------

type Listener = () => void;

/**
 * The signed-in user's scheduled messages, keyed by company and user. It holds
 * unsent message text, so the Connect scope reset clears it (scopeStores.ts).
 */
class ScheduledStore {
  private rows = new Map<string, ScheduledMessage[]>();
  private listeners = new Set<Listener>();
  key(companyId: string, userId: string) {
    return JSON.stringify([companyId, userId]);
  }
  get(key: string): ScheduledMessage[] {
    return this.rows.get(key) ?? EMPTY;
  }
  set(key: string, rows: ScheduledMessage[]) {
    this.rows.set(key, [...rows].sort(order));
    this.emit();
  }
  /** Applies one changed row (create, edit, cancel, a lost race's answer). */
  upsert(key: string, row: ScheduledMessage) {
    const rows = this.get(key).filter((r) => r.id !== row.id);
    if (row.status === "scheduled" || row.status === "failed") rows.push(row);
    this.set(key, rows);
  }
  remove(key: string, id: string) {
    this.set(key, this.get(key).filter((r) => r.id !== id));
  }
  /** A message arrived: a pending schedule with its client ID was sent. */
  delivered(key: string, clientMessageId: string): boolean {
    const rows = this.get(key);
    const left = rows.filter((r) => !(r.status === "scheduled" && r.clientMessageId === clientMessageId));
    if (left.length === rows.length) return false;
    this.set(key, left);
    return true;
  }
  size() {
    let n = 0;
    for (const rows of this.rows.values()) n += rows.length;
    return n;
  }
  clear() {
    this.rows.clear();
    this.emit();
  }
  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private emit() {
    for (const listener of [...this.listeners]) listener();
  }
}

const EMPTY: ScheduledMessage[] = [];
const order = (a: ScheduledMessage, b: ScheduledMessage) =>
  a.sendAt < b.sendAt ? -1 : a.sendAt > b.sendAt ? 1 : a.id < b.id ? -1 : 1;

export const scheduledStore = new ScheduledStore();

export function clearScheduledMessages() {
  scheduledStore.clear();
}

/** The pending and failed schedules of one room, in time order. */
export function roomSchedules(rows: readonly ScheduledMessage[], conversationId: string): ScheduledMessage[] {
  return rows.filter((r) => r.conversationId === conversationId);
}

export const LOST_ROOM_LABEL = "a conversation you no longer have access to";

/**
 * Where a schedule goes, for the cross-room list. A room the server marks as
 * no longer accessible is never named (even if a stale local list still has
 * it); an accessible room the device has not loaded is "a conversation".
 */
export function scheduledRoomLabel(row: ScheduledMessage, title: string | undefined): string {
  if (row.roomAccessible === false) return LOST_ROOM_LABEL;
  return title || "a conversation";
}

/** All pending and failed schedules across rooms, failed first, then by time. */
export function scheduledOverview(rows: readonly ScheduledMessage[]): ScheduledMessage[] {
  return rows
    .filter((r) => r.status === "scheduled" || r.status === "failed")
    .slice()
    .sort((a, b) => (a.status === b.status ? Date.parse(a.sendAt) - Date.parse(b.sendAt) : a.status === "failed" ? -1 : 1));
}
