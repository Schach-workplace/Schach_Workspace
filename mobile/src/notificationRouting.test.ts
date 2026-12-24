import { expect, it } from "vitest";
import {
  AuthorizedNotificationTarget,
  type NotificationDestination,
} from "./notificationTarget";
const session = async () => ({
  user: { id: "u" },
  companies: [{ id: "c" }, { id: "d" }],
});
function target(authorize = async () => {}, generation = () => 0) {
  const opened: NotificationDestination[] = [];
  const n = new AuthorizedNotificationTarget(
    session,
    authorize,
    (t) => opened.push(t),
    generation,
  );
  return { n, opened };
}
it("opens Inbox for unknown or malformed payloads instead of doing nothing", async () => {
  const { n, opened } = target();
  await n.open(undefined, "r1");
  await n.open({ taskId: "t" }, "r2");
  await n.open({ eventId: 4, companyId: "c" }, "r3");
  expect(opened).toEqual([{ inbox: true }, { inbox: true }, { inbox: true }]);
  // The same delivered notification (cold start + listener) opens once.
  await n.open({ taskId: "t" }, "r2");
  expect(opened).toHaveLength(3);
});
// U-NOTIF-08: every type of alert of backend/platform/push_providers.go (nativePushTitle)
it.each([
  ["message_created", { messageId: "m" }, { messageId: "m" }],
  ["message_automated", { messageId: "m" }, { messageId: "m" }],
  ["message_mention", { messageId: "m" }, { messageId: "m" }],
  ["thread_reply", { messageId: "m", threadRootId: "root" }, { messageId: "root" }],
  ["call_missed", {}, {}],
  ["meeting_reminder", { meetingId: "meet", occurrenceId: "o" }, { meetingId: "meet", occurrenceId: "o" }],
  ["meeting_invitation", { meetingId: "meet", occurrenceId: "o" }, { meetingId: "meet", occurrenceId: "o" }],
  ["meeting_lobby", { meetingId: "meet", occurrenceId: "o" }, { meetingId: "meet", occurrenceId: "o", panel: "lobby" }],
])("opens the page of the chat alert %s, once", async (kind, found, wanted) => {
  const opened: NotificationDestination[] = [];
  const n = new AuthorizedNotificationTarget(session, async () => {}, (t) => opened.push(t), () => 0, undefined,
    async (companyId, eventId) => ({ companyId, eventId, conversationId: "room", kind, ...found }));
  const hint = { eventId: "e", companyId: "c", conversationId: "room" };
  await Promise.all([n.open(hint), n.open(hint)]);
  await n.open(hint);
  expect(opened).toEqual([{ companyId: "c", conversationId: "room", ...wanted }]);
});
it.each([
  ["task", "", { taskId: "s" }],
  ["expense", "", { expenseId: "s" }],
  ["goal", "", "/goals/[id]"],
  ["intake", "", "/intake/[id]"],
  ["report_export", "", "/report/[id]"],
  ["finance_extraction", "", "/finance/assistance"],
  ["finance_duplicate", "", "/finance/assistance"],
  ["finance_reconciliation", "#finance?company=c&import=i", "/finance/assistance"],
  ["record", "#connect?conversation=room&message=m", "/chat/[id]"],
  ["bookmark", "#connect?conversation=room&message=m", "/chat/[id]"],
  ["something new", "", { inbox: true }],
])("opens the page of the work alert %s", async (sourceKind, link, wanted) => {
  const opened: NotificationDestination[] = [];
  const n = new AuthorizedNotificationTarget(session, async () => {}, (t) => opened.push(t), () => 0,
    async (companyId) => ({ companyId, sourceKind, sourceId: "s", link }));
  await n.open({ eventId: "e", companyId: "c", attentionId: "a" });
  expect(opened).toHaveLength(1);
  expect(opened[0]).toMatchObject(typeof wanted === "string" ? { companyId: "c", route: { pathname: wanted } } : wanted);
});
it("routes company hints without a conversation to that company's Inbox", async () => {
  const { n, opened } = target();
  await n.open({ eventId: "e1", companyId: "d" });
  expect(opened).toEqual([{ companyId: "d", inbox: true }]);
  await expect(n.open({ eventId: "e2", companyId: "foreign" })).rejects.toThrow(
    "Notification company unavailable.",
  );
  expect(opened).toHaveLength(1);
});
it("still requires authorization for conversation hints and drops stale ones", async () => {
  let generation = 0;
  let release: () => void = () => {};
  const { n, opened } = target(
    () => new Promise<void>((r) => (release = r)),
    () => generation,
  );
  const pending = n.open({ eventId: "e", companyId: "c", conversationId: "a" });
  await Promise.resolve();
  await Promise.resolve();
  generation++;
  release();
  await pending;
  expect(opened).toEqual([]);
  const ok = target();
  await ok.n.open({ eventId: "e4", companyId: "c", conversationId: "b" });
  expect(ok.opened).toEqual([{ companyId: "c", conversationId: "b" }]);
});
