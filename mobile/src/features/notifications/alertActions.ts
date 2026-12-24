// M10-T09: what the app does for an alert of the phone, also when no page of it is open: asking for the words and the
// buttons Reply, Mark read, Clear, Approve and Reject. The native part guards against a second press; the server
// takes a message with the same number only once. Buttons that open the app come through parseOpenedAlert.
import { lobbyErrorText, lobbyPaths } from "../../../../shared/communication/meetingLobby";
import { notificationPaths, parseAlertPreview } from "../../../../shared/communication/notifications";
import type { SchachNativeCallsModule } from "../../callsNative/bridge";
import { alertContent, type AlertContent } from "./alertContent";
import type { IosAlertPress } from "./iosAlertButtons";

const WORKS = ["words", "reply", "mark_read", "clear", "approve", "reject"] as const;
type Work = (typeof WORKS)[number];

/** The alert as the native part keeps it; without an answer of the server only the ids are there. */
export type TaskAlert = Partial<AlertContent> &
  Pick<AlertContent, "eventId" | "companyId"> & {
    /** What the person typed, and the number of the message for every try. */
    words?: string;
    replyId?: string;
  };
export interface AlertTask {
  work: Work;
  alert: TaskAlert;
}

type AlertNative = Pick<SchachNativeCallsModule, "reset"> &
  Partial<Pick<SchachNativeCallsModule, "showAlert" | "alertDone" | "shownAlerts">>;

export interface AlertDeps {
  native: AlertNative;
  token(): string;
  restore(): Promise<void>;
  request<T>(path: string, method?: string, body?: unknown): Promise<T>;
  /** Tells the server that this phone showed the alert. */
  displayed(companyId: string, eventId: string): Promise<void>;
  /** The lists and numbers of the open app read again. */
  changed(): Promise<void>;
  chatIsOpen(conversationId: string): Promise<boolean>;
}
/** What a button needs. */
type ButtonDeps = Pick<AlertDeps, "request" | "changed"> & { native: Pick<AlertNative, "alertDone"> };

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);

function parseJson(raw: unknown): Record<string, unknown> | null {
  try {
    const value: unknown = typeof raw === "string" && raw ? JSON.parse(raw) : null;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Null for every other task (a call). */
export function parseAlertTask(data: unknown): AlertTask | null {
  const { action, alert: raw } = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const work = WORKS.find((name) => action === `alert_${name}`);
  const alert = work && parseJson(raw);
  if (!alert || !isId(alert.eventId) || !isId(alert.companyId)) return null;
  return { work, alert: alert as TaskAlert };
}

export interface OpenedAlert {
  button: string;
  /** The ids, as in the alert of the server. AuthorizedNotificationTarget checks them again. */
  data: { eventId: string; companyId: string; conversationId?: string; attentionId?: string };
}

export function parseOpenedAlert(raw: unknown): OpenedAlert | null {
  const v = parseJson(raw);
  if (!v || !isId(v.eventId) || !isId(v.companyId)) return null;
  return {
    button: typeof v.button === "string" ? v.button : "open",
    data: {
      eventId: v.eventId,
      companyId: v.companyId,
      ...(isId(v.conversationId) ? { conversationId: v.conversationId } : {}),
      ...(isId(v.attentionId) ? { attentionId: v.attentionId } : {}),
    },
  };
}

export async function runAlertTask({ work, alert }: AlertTask, deps: AlertDeps): Promise<void> {
  if (!deps.token()) await deps.restore().catch(() => {});
  if (!deps.token()) {
    // Signed out on this phone: no alert of the last person may stay.
    await deps.native.reset("signed_out").catch(() => {});
    return;
  }
  switch (work) {
    case "words":
      return showWords(alert, deps);
    case "reply":
      return reply(alert, deps);
    case "approve":
    case "reject":
      return decide(alert, work, deps);
    case "mark_read":
    case "clear":
      return markRead(alert, deps);
  }
}

const statusOf = (e: unknown) => (e as { status?: unknown } | null)?.status;

async function showWords(alert: TaskAlert, deps: AlertDeps) {
  const { eventId, companyId } = alert;
  let answer: unknown;
  try {
    answer = await deps.request<unknown>(notificationPaths.preview(companyId, eventId));
  } catch (e) {
    // No longer true, or not for this person. Without any answer the native part shows the general text.
    if (statusOf(e) === 404) await deps.native.showAlert?.(eventId, "").catch(() => {});
    // The session ended on the server.
    if (statusOf(e) === 401) await deps.native.reset("signed_out").catch(() => {});
    return;
  }
  const preview = parseAlertPreview(answer);
  if (!preview || preview.eventId !== eventId) return;
  const message = preview.type === "message" || preview.type === "mention";
  // The person reads this chat now (G-NOTIF-C10)
  const reading = message && !!preview.conversationId && (await deps.chatIsOpen(preview.conversationId).catch(() => false));
  const content: AlertContent = { ...alertContent(preview), ...(alert.quiet === true ? { quiet: true } : {}) };
  await deps.native.showAlert?.(eventId, reading ? "" : JSON.stringify(content)).catch(() => {});
  if (!reading) await deps.displayed(companyId, eventId).catch(() => {});
  await deps.changed().catch(() => {});
  await checkShownAlerts(deps, eventId);
}

/**
 * M10-T09.4: takes away what is no longer true: read on another device, a guest who was let in, a meeting that moved.
 * The server sends nothing for this, so the app asks when it opens and when a new alert comes.
 */
export async function checkShownAlerts({ native, request }: Pick<AlertDeps, "native" | "request">, except = "") {
  let shown: unknown;
  try {
    shown = JSON.parse((await native.shownAlerts?.()) ?? "[]");
  } catch {
    return;
  }
  if (!Array.isArray(shown)) return;
  await Promise.all(
    (shown as Record<string, unknown>[]).map(async ({ eventId, companyId }) => {
      if (!isId(eventId) || !isId(companyId) || eventId === except) return;
      try {
        await request(notificationPaths.preview(companyId, eventId));
      } catch (e) {
        if (statusOf(e) === 404) await native.showAlert?.(eventId, "").catch(() => {});
      }
    }),
  );
}

const chatPath = (companyId: string, conversationId: string) =>
  `/companies/${encodeURIComponent(companyId)}/conversations/${encodeURIComponent(conversationId)}`;

const finish = (deps: ButtonDeps, alert: TaskAlert, result: "done" | "failed" | "said", text = "") =>
  Promise.resolve(deps.native.alertDone?.(alert.eventId, result, text)).catch(() => {});

async function reply(alert: TaskAlert, deps: ButtonDeps) {
  const { companyId, conversationId, words, replyId, threadRootId } = alert;
  if (!conversationId || !words || !replyId) return finish(deps, alert, "failed");
  try {
    await deps.request(`${chatPath(companyId, conversationId)}/messages`, "POST", {
      clientMessageId: replyId,
      body: words,
      replyToId: threadRootId ?? "",
    });
  } catch {
    // The native part keeps the words and offers Try again with the same number (G-NOTIF-B06).
    return finish(deps, alert, "failed");
  }
  await finish(deps, alert, "done");
  // Who answers has read it.
  await markRead(alert, deps);
}

/** The alert is gone already. If this fails the message only stays unread. */
async function markRead(alert: TaskAlert, deps: ButtonDeps) {
  const { companyId, conversationId, messageId, eventId } = alert;
  if (conversationId && messageId) {
    const chat = chatPath(companyId, conversationId);
    await deps
      .request<{ anchor?: { sequence?: number } }>(`${chat}/messages/${encodeURIComponent(messageId)}/anchor`)
      .then(({ anchor }) => anchor?.sequence && deps.request(`${chat}/read`, "POST", { sequence: anchor.sequence }))
      .catch(() => {});
  }
  await deps.request(notificationPaths.read(companyId), "POST", { eventIds: [eventId] }).catch(() => {});
  await deps.changed().catch(() => {});
}

const OVER = ["meeting_cancelled", "meeting_ended"];
// Another host was faster, or the person left (G-NOTIF-B08)
const DECIDED = "This was already decided.";

async function decide(alert: TaskAlert, work: "approve" | "reject", deps: ButtonDeps) {
  const { companyId, meetingId, waitingId, waitingVersion } = alert;
  if (!meetingId || !waitingId) return finish(deps, alert, "failed");
  try {
    await deps.request(lobbyPaths.decide(companyId, meetingId, waitingId, work === "approve" ? "admit" : "reject"), "POST", {
      expectedVersion: waitingVersion ?? 0,
    });
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    const status = statusOf(e);
    if (code === "meeting_full") return finish(deps, alert, "failed", lobbyErrorText(code, ""));
    if (typeof code === "string" && OVER.includes(code)) return finish(deps, alert, "said", lobbyErrorText(code, ""));
    if (status === 404 || status === 409 || status === 410) return finish(deps, alert, "said", DECIDED);
    return finish(deps, alert, "failed");
  }
  await finish(deps, alert, "done");
  await deps.changed().catch(() => {});
}

// ---- The buttons of an iPhone alert (M10-T11.2) ----

const DIRECT = ["reply", "mark_read", "clear", "approve", "reject"] as const;
export type DirectPress = IosAlertPress & { action: (typeof DIRECT)[number] };
/** All other buttons only open a page. */
export const isDirectPress = (press: IosAlertPress): press is DirectPress => DIRECT.some((name) => name === press.action);

export interface PressResult {
  ok: boolean;
  /** For the person. Empty when there is nothing to say. */
  message: string;
  /** The same press may be tried again. */
  canRetry: boolean;
}

/**
 * An iPhone takes the alert away when a button is pressed, so the app tells the result. The alert has only ids:
 * the thread, the number of the message and the waiting person come from the server first.
 */
export async function runPressedButton(
  { action, companyId, eventId, text }: DirectPress,
  { request, changed }: Pick<AlertDeps, "request" | "changed">,
): Promise<PressResult> {
  let outcome = { result: "done", said: "" };
  const deps: ButtonDeps = {
    request,
    changed,
    native: {
      alertDone: async (_, result, said) => {
        outcome = { result, said };
      },
    },
  };
  let alert: TaskAlert = { eventId, companyId };
  let gone = false;
  try {
    const preview = parseAlertPreview(await request<unknown>(notificationPaths.preview(companyId, eventId)));
    if (preview?.eventId === eventId && preview.companyId === companyId) alert = alertContent(preview);
  } catch (e) {
    gone = statusOf(e) === 404;
  }
  switch (action) {
    case "reply":
      // Without the answer above the thread is unknown, so nothing is sent. One number for every try.
      await reply({ ...alert, words: text, replyId: "alert-" + eventId }, deps);
      break;
    case "approve":
    case "reject":
      if (gone) await finish(deps, alert, "said", DECIDED);
      else await decide(alert, action, deps);
      break;
    case "mark_read":
    case "clear":
      await markRead(alert, deps);
  }
  const { result, said } = outcome;
  if (result === "done")
    return { ok: true, message: action === "approve" ? "Request approved" : action === "reject" ? "Request rejected" : "", canRetry: false };
  const problem = action === "reply" ? `Message not sent: ${text ?? ""}` : "This did not work. Try again.";
  return { ok: false, message: said || problem, canRetry: result === "failed" };
}
