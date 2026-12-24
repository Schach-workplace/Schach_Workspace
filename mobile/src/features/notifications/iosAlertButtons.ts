// M10-T11.2: the buttons of alerts on iPhone. They show after a long press (G-NOTIF-D04).
//
// An iPhone picks the buttons by the category of the alert:
// - with details on, plugins/alertContent/ios/NotificationService.swift asks the server which buttons this
//   person may use now, and writes "actions_" and their names;
// - with details off, the category is the type of the alert, as the server sent it.
import type * as NotificationTypes from "expo-notifications";
import { ALERT_ACTIONS, type AlertAction } from "../../../../shared/communication/notifications";

type Button = Exclude<AlertAction, "open">; // a tap on the alert itself opens it
type Category = { id: string; general: string; actions: readonly Button[] };

// The words when the iPhone hides previews.
const MESSAGE = "New message";
const MISSED = "Missed call";
const SOON = "Meeting soon";
const INVITED = "Meeting invitation";
const WAITING = "Someone is waiting to join";

// Every set that the server can send (backend/platform/notification_preview.go), in its order.
const allowed: readonly [general: string, ...actions: Button[]][] = [
  [MESSAGE, "reply", "mark_read"],
  [MESSAGE, "mark_read"],
  [MISSED, "call_back", "message"],
  [MISSED, "call_back"],
  [MISSED, "message"],
  [MISSED, "open_chat", "clear"],
  [SOON, "join", "details"],
  [INVITED, "details"],
  [WAITING, "reject", "approve"],
];

export const iosAlertCategories: readonly Category[] = [
  ...allowed.map(([general, ...actions]) => ({ id: "actions_" + actions.join("_"), general, actions })),
  { id: "message", general: MESSAGE, actions: ["reply", "mark_read"] },
  { id: "mention", general: "You were mentioned", actions: ["reply", "mark_read"] },
  // Details are off, so nobody knows here if it was a group. These two fit both.
  { id: "missed_call", general: MISSED, actions: ["open_chat", "clear"] },
  { id: "meeting_reminder", general: SOON, actions: ["join", "details"] },
  { id: "meeting_invitation", general: INVITED, actions: ["details"] },
  // Nobody lets a person in without seeing the name: a tap opens the waiting list.
  { id: "meeting_lobby", general: WAITING, actions: [] },
  { id: "work", general: "New in Workplace", actions: [] },
];

const titles: Readonly<Record<Button, string>> = {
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
};
const NEEDS_UNLOCK: readonly Button[] = ["reply", "approve", "reject"];
// All others open the app. That also unlocks the phone, and only then iOS promises that the app gets the
// button when it was closed.
const IN_BACKGROUND: readonly Button[] = ["mark_read", "clear"];

function button(action: Button): NotificationTypes.NotificationAction {
  return {
    identifier: action,
    buttonTitle: titles[action],
    ...(action === "reply" ? { textInput: { submitButtonTitle: "Send", placeholder: "Write a reply" } } : {}),
    options: {
      isAuthenticationRequired: NEEDS_UNLOCK.includes(action),
      opensAppToForeground: !IN_BACKGROUND.includes(action),
    },
  };
}

/** iPhone only. Doing it again changes nothing. */
export async function setIosAlertButtons(Notifications: Pick<typeof NotificationTypes, "setNotificationCategoryAsync">) {
  for (const { id, general, actions } of iosAlertCategories)
    await Notifications.setNotificationCategoryAsync(id, actions.map(button), { previewPlaceholder: general });
}

/**
 * The ids of an alert. On iPhone expo-notifications leaves `content.data` empty for an alert that did not
 * come through the servers of Expo; the whole alert is in the trigger.
 */
export function alertData(notification: NotificationTypes.Notification | undefined): Record<string, unknown> {
  const request = notification?.request;
  const trigger = request?.trigger;
  const payload = trigger && "type" in trigger && trigger.type === "push" ? trigger.payload : undefined;
  return { ...payload, ...request?.content?.data };
}

export type IosAlertPress = {
  action: Button;
  companyId: string;
  eventId: string;
  conversationId?: string;
  text?: string; // the words of a reply
};

const ID = /^[A-Za-z0-9_-]{1,100}$/;

/** The button that was pressed; null for a tap on the alert itself and for anything unknown. */
export function iosAlertPress(response: NotificationTypes.NotificationResponse): IosAlertPress | null {
  const action = ALERT_ACTIONS.find((name) => name === response.actionIdentifier);
  if (!action || action === "open") return null;
  const { companyId, eventId, conversationId } = alertData(response.notification);
  if (typeof companyId !== "string" || !ID.test(companyId) || typeof eventId !== "string" || !ID.test(eventId)) return null;
  const text = response.userText?.trim();
  if (action === "reply" && !text) return null;
  return {
    action,
    companyId,
    eventId,
    ...(typeof conversationId === "string" && ID.test(conversationId) ? { conversationId } : {}),
    ...(action === "reply" ? { text } : {}),
  };
}
