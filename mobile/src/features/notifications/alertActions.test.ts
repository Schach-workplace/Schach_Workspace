// U-NOTIF-15: the words and the buttons of an alert, without a page of the app.
import { beforeEach, expect, it, vi } from "vitest";
import {
  checkShownAlerts, isDirectPress, parseAlertTask, parseOpenedAlert, runAlertTask, runPressedButton, type AlertDeps, type DirectPress,
} from "./alertActions";

type Answer = (body?: unknown) => unknown;
let answers: Record<string, Answer>;
let sent: { line: string; body: unknown }[];
let log: string[];
let shown: object[];
let openChat: string;

const fail = (status: number, code = "") => () => {
  throw Object.assign(new Error(code), { status, code });
};
function deps(token = "token"): AlertDeps {
  return {
    native: {
      reset: async (reason) => void log.push(`reset:${reason}`),
      showAlert: async (id, content) => void log.push(`show:${id}:${content ? (JSON.parse(content) as { title: string }).title : "gone"}`),
      alertDone: async (id, result, text) => void log.push(`${result}:${id}:${text}`),
      shownAlerts: async () => JSON.stringify(shown),
    },
    token: () => token,
    restore: async () => {},
    request: (async (path: string, method = "GET", body?: unknown) => {
      const line = `${method} ${path}`;
      sent.push({ line, body });
      return (answers[line] ?? fail(500))(body);
    }) as AlertDeps["request"],
    displayed: async (_, id) => void log.push(`displayed:${id}`),
    changed: async () => {},
    chatIsOpen: async (id) => id === openChat,
  };
}
const run = (work: string, alert: object, token?: string) => {
  const task = parseAlertTask({ action: `alert_${work}`, alert: JSON.stringify({ eventId: "e", companyId: "c", ...alert }) });
  return runAlertTask(task!, deps(token));
};
const lines = () => sent.map(({ line }) => line);

const PREVIEW = "GET /companies/c/communication/notifications/e/preview";
const SEND = "POST /companies/c/conversations/room/messages";
const DECIDE = "POST /companies/c/meetings/m/lobby/w/admit";
const message = {
  companyId: "c", eventId: "e", type: "message", kind: "message", general: "New message", title: "Person One", text: "Hello",
  count: 1, showDetails: true, actions: ["reply", "mark_read"], conversationId: "room", messageId: "msg",
};
const reply = { conversationId: "room", messageId: "msg", words: "On my way", replyId: "alert-1" };
const guest = { meetingId: "m", waitingId: "w", waitingVersion: 4 };

beforeEach(() => {
  answers = {};
  sent = [];
  log = [];
  shown = [];
  openChat = "";
});

it("takes only a complete task of an alert", () => {
  const alert = JSON.stringify({ eventId: "e", companyId: "c" });
  expect(parseAlertTask({ action: "alert_reply", alert })).toEqual({ work: "reply", alert: { eventId: "e", companyId: "c" } });
  for (const task of [null, { action: "validate", alert }, { action: "alert_other", alert }, { action: "alert_reply", alert: "{" }, { action: "alert_reply", alert: '{"eventId":"../x","companyId":"c"}' }])
    expect(parseAlertTask(task)).toBeNull();
});

it("reads the alert that was tapped, with its ids only", () => {
  expect(parseOpenedAlert('{"button":"join","eventId":"e","companyId":"c","conversationId":"room","title":"x"}')).toEqual({
    button: "join", data: { eventId: "e", companyId: "c", conversationId: "room" },
  });
  expect(parseOpenedAlert("")).toBeNull();
});

it("shows the words and tells the server that they were shown", async () => {
  answers[PREVIEW] = () => message;
  await run("words", {});
  expect(log).toEqual(["show:e:Person One", "displayed:e"]);
});

it("takes away what is no longer true, and leaves the general text without an answer", async () => {
  answers[PREVIEW] = fail(404);
  await run("words", {});
  expect(log).toEqual(["show:e:gone"]);
  log = [];
  for (const answer of [fail(500), fail(0), () => ({ surprise: true })]) {
    answers[PREVIEW] = answer;
    await run("words", {});
  }
  expect(log).toEqual([]);
});

it("shows nothing for the chat that is open", async () => {
  answers[PREVIEW] = () => message;
  openChat = "room";
  await run("words", {});
  expect(log).toEqual(["show:e:gone"]);
});

it("takes every alert away when nobody is signed in, or the session ended", async () => {
  await run("reply", reply, "");
  expect(sent).toEqual([]);
  answers[PREVIEW] = fail(401);
  await run("words", {});
  expect(log).toEqual(["reset:signed_out", "reset:signed_out"]);
});

it("sends one message with the number of the alert, and marks the chat read", async () => {
  answers[SEND] = () => ({});
  answers["GET /companies/c/conversations/room/messages/msg/anchor"] = () => ({ anchor: { sequence: 7 } });
  answers["POST /companies/c/conversations/room/read"] = () => ({});
  answers["POST /companies/c/communication/notifications/read"] = () => ({});
  await run("reply", reply);
  expect(log).toEqual(["done:e:"]);
  expect(sent.filter(({ line }) => line === SEND)).toEqual([{ line: SEND, body: { clientMessageId: "alert-1", body: "On my way", replyToId: "" } }]);
  expect(sent.slice(-2)).toEqual([
    { line: "POST /companies/c/conversations/room/read", body: { sequence: 7 } },
    { line: "POST /companies/c/communication/notifications/read", body: { eventIds: ["e"] } },
  ]);
});

it("answers in the thread of the message", async () => {
  answers[SEND] = () => ({});
  await run("reply", { ...reply, threadRootId: "root" });
  expect(sent[0]?.body).toMatchObject({ replyToId: "root" });
});

it("says that a message was not sent, and Try again uses the same number", async () => {
  answers[SEND] = fail(0);
  await run("reply", reply);
  expect(log).toEqual(["failed:e:"]);
  expect(lines()).toEqual([SEND]);
  answers[SEND] = () => ({});
  await run("reply", reply);
  expect(log.at(-1)).toBe("done:e:");
  const ids = sent.filter(({ line }) => line === SEND).map(({ body }) => (body as { clientMessageId: string }).clientMessageId);
  expect(ids).toEqual(["alert-1", "alert-1"]);
});

it("marks read without sending a message", async () => {
  await run("mark_read", { conversationId: "room", messageId: "msg" });
  expect(lines()).not.toContain(SEND);
  expect(lines().at(-1)).toBe("POST /companies/c/communication/notifications/read");
});

it("lets a person in with the version that the alert showed", async () => {
  answers[DECIDE] = () => ({});
  await run("approve", guest);
  expect(sent).toEqual([{ line: DECIDE, body: { expectedVersion: 4 } }]);
  expect(log).toEqual(["done:e:"]);
  await run("reject", guest);
  expect(lines().at(-1)).toBe("POST /companies/c/meetings/m/lobby/w/reject");
});

it.each([
  [409, "version_conflict", "said:e:This was already decided."],
  [404, "", "said:e:This was already decided."],
  [409, "meeting_cancelled", "said:e:"],
  [409, "meeting_full", "failed:e:This meeting is full."],
  [500, "", "failed:e:"],
])("says what became of the guest after %s %s", async (status, code, result) => {
  answers[DECIDE] = fail(status, code);
  await run("approve", guest);
  expect(log).toHaveLength(1);
  expect(log[0]?.startsWith(result)).toBe(true);
});

// U-NOTIF-18: the alert of an iPhone has only ids, and it is gone when a button was pressed.
const pressed = (action: DirectPress["action"], text?: string) =>
  runPressedButton({ action, companyId: "c", eventId: "e", ...(text ? { text } : {}) }, deps());

it("knows which buttons of an iPhone alert only open a page", () => {
  const direct = (action: DirectPress["action"] | "join" | "details" | "call_back" | "message" | "open_chat") =>
    isDirectPress({ action, companyId: "c", eventId: "e" });
  expect((["reply", "mark_read", "clear", "approve", "reject"] as const).every(direct)).toBe(true);
  expect((["join", "details", "call_back", "message", "open_chat"] as const).some(direct)).toBe(false);
});

it("asks for the thread before it sends a reply from an iPhone", async () => {
  answers[PREVIEW] = () => ({ ...message, threadRootId: "root" });
  answers[SEND] = () => ({});
  expect(await pressed("reply", "On my way")).toEqual({ ok: true, message: "", canRetry: false });
  expect(sent.find(({ line }) => line === SEND)?.body).toEqual({ clientMessageId: "alert-e", body: "On my way", replyToId: "root" });
});

it("sends no reply from an iPhone when the thread is unknown, and keeps the words", async () => {
  answers[PREVIEW] = fail(0);
  expect(await pressed("reply", "On my way")).toEqual({ ok: false, message: "Message not sent: On my way", canRetry: true });
  expect(lines()).toEqual([PREVIEW]);
});

it("lets a person in from an iPhone, and says when it was decided already", async () => {
  answers[PREVIEW] = () => ({ ...message, type: "meeting_lobby", ...guest });
  answers[DECIDE] = () => ({});
  expect(await pressed("approve")).toEqual({ ok: true, message: "Request approved", canRetry: false });
  expect(sent.at(-1)).toEqual({ line: DECIDE, body: { expectedVersion: 4 } });
  const decided = { ok: false, message: "This was already decided.", canRetry: false };
  answers[DECIDE] = fail(409, "version_conflict");
  expect(await pressed("approve")).toEqual(decided);
  answers[PREVIEW] = fail(404);
  expect(await pressed("reject")).toEqual(decided);
});

it("takes away only the shown alerts that are over", async () => {
  shown = [{ eventId: "e", companyId: "c" }, { eventId: "over", companyId: "c" }, { eventId: "offline", companyId: "c" }, { eventId: "../x", companyId: "c" }];
  answers[PREVIEW] = () => message;
  answers["GET /companies/c/communication/notifications/over/preview"] = fail(404);
  await checkShownAlerts(deps());
  expect(log).toEqual(["show:over:gone"]);
  expect(sent).toHaveLength(3);
});
