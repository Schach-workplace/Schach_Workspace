// M10-T09.2: what an alert of the phone says and which buttons it has. The server gives the facts, this file the
// words. The native part (plugins/nativeCalls/android/SchachAlerts.kt) shows them, and on a locked phone only
// `general` when the details are off.
import type { AlertAction, AlertPreview, AlertType } from "../../../../shared/communication/notifications";
import { messagePreview } from "../../../../shared/communication/richText";

export interface AlertButton {
  id: AlertAction;
  label: string;
}

export interface AlertContent {
  eventId: string;
  companyId: string;
  type: AlertType;
  title: string;
  text: string;
  /** Without any name or word. */
  general: string;
  showDetails: boolean;
  group: boolean;
  /** Whose letters the picture shows. */
  person: string;
  buttons: AlertButton[];
  /** When it happened, and when it stops being true (milliseconds). */
  at?: number;
  until?: number;
  /** No sound and no banner. */
  quiet?: boolean;
  conversationId?: string;
  attentionId?: string;
  messageId?: string;
  /** The message belongs to this thread: the answer goes there too. */
  threadRootId?: string;
  callId?: string;
  callKind?: string;
  meetingId?: string;
  occurrenceId?: string;
  waitingId?: string;
  waitingVersion?: number;
}

const LABELS: Record<AlertAction, string> = {
  reply: "Reply",
  mark_read: "Mark read",
  join: "Join",
  details: "Details",
  approve: "Approve",
  reject: "Reject",
  call_back: "Call back",
  message: "Message",
  open_chat: "Open chat",
  clear: "Clear",
  open: "Open",
};
const MAX_WORDS = 300;
const MINUTE = 60_000;

/** The minutes count from the moment the alert shows, not from when the server sent it (G-NOTIF-B07). */
export function startsText(startAt: string | undefined, now: number): string {
  const start = Date.parse(startAt ?? "");
  if (Number.isNaN(start)) return "";
  const minutes = Math.ceil((start - now) / MINUTE);
  if (minutes < 1) return "Started already.";
  if (minutes < 60) return `Starts in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
  const hours = Math.floor(minutes / 60);
  return `Starts in ${hours} ${hours === 1 ? "hour" : "hours"}.`;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

function words(p: AlertPreview, now: number): { title: string; text: string } {
  switch (p.type) {
    case "message":
    case "mention": {
      // Without words it is only a file
      const said = p.text ? messagePreview(p.text, { format: p.format }, MAX_WORDS) : "New message";
      // A workflow is never announced as a person (T050)
      const from = p.automated ? "Automated message" : p.group ? firstName(p.personName ?? "") : "";
      return {
        title: p.count > 1 ? `${p.title}, ${p.count} new` : p.title,
        text: from ? `${from}: ${said}` : said,
      };
    }
    case "missed_call": {
      const kind = p.callKind === "video" ? "video" : "voice";
      return {
        title: p.group ? `Missed group ${kind} call` : `Missed ${kind} call`,
        text: (p.group ? p.conversationName : p.personName) ?? p.title,
      };
    }
    case "meeting_reminder":
      return { title: p.title, text: startsText(p.startAt, now) };
    case "meeting_invitation":
      return { title: p.title, text: p.personName ? `${p.personName} invited you to this meeting.` : p.general };
    case "meeting_lobby":
      return {
        title: p.waitingName ? `${p.waitingName} wants to join` : p.general,
        text: p.waitingGuest ? `Guest. ${p.title}` : p.title,
      };
    case "work":
      return { title: p.title, text: [p.text && messagePreview(p.text, { format: p.format }, MAX_WORDS), p.detail].filter(Boolean).join(". ") };
  }
}

/** The order of the design. A group chat opens; only a chat with one person is answered from the alert. */
function order(p: AlertPreview): readonly AlertAction[] {
  switch (p.type) {
    case "message":
    case "mention":
      return p.group ? ["open", "mark_read"] : ["reply", "mark_read"];
    case "missed_call":
      return p.group ? ["open_chat", "clear"] : ["call_back", "message"];
    case "meeting_reminder":
    case "meeting_invitation":
      return ["join", "details"];
    case "meeting_lobby":
      return ["reject", "approve"];
    case "work":
      return ["open"];
  }
}

export function alertContent(p: AlertPreview, now = Date.now()): AlertContent {
  const { title, text } = words(p, now);
  const time = (value: string | undefined) => {
    const at = Date.parse(value ?? "");
    return Number.isNaN(at) ? undefined : at;
  };
  // Opening is always possible, so the server does not list it for a chat
  const allowed = (id: AlertAction) => id === "open" || p.actions.includes(id);
  return {
    eventId: p.eventId,
    companyId: p.companyId,
    type: p.type,
    title,
    text,
    general: p.general,
    showDetails: p.showDetails,
    group: p.group,
    person: p.automated ? "" : (p.personName ?? ""),
    buttons: order(p).filter(allowed).map((id) => ({ id, label: LABELS[id] })),
    at: time(p.at),
    until: p.meetingId ? time(p.endAt) : undefined,
    conversationId: p.conversationId,
    attentionId: p.attentionId,
    messageId: p.messageId,
    threadRootId: p.threadRootId,
    callId: p.callId,
    callKind: p.callKind,
    meetingId: p.meetingId,
    occurrenceId: p.occurrenceId,
    waitingId: p.waitingId,
    waitingVersion: p.waitingVersion,
  };
}
