import { expect, it } from "vitest";
import { AuthorizedNotificationTarget } from "./notificationTarget";
it("leaves protected notifications retryable while the password change is required", async () => {
  let required = true;
  const opened: unknown[] = [];
  const target = new AuthorizedNotificationTarget(
    async () => ({ user: { id: "u" }, companies: [{ id: "c" }], passwordChangeRequired: required }),
    async () => { expect(required).toBe(false); },
    (item) => opened.push(item), () => 1,
  );
  const hint = { eventId: "same", companyId: "c", conversationId: "room" };
  await target.open(hint);
  expect(opened).toEqual([]);
  required = false;
  await target.open(hint);
  expect(opened).toEqual([{ companyId: "c", conversationId: "room" }]);
});
it("deduplicates body-free hints and refuses foreign companies or denied private targets", async () => {
  let opened: any[] = [];
  let authorized = 0;
  const session = async () => ({ user: { id: "u" }, companies: [{ id: "c" }] });
  const n = new AuthorizedNotificationTarget(
    session,
    async () => {
      authorized++;
    },
    (target) => opened.push(target),
    () => 0,
  );
  await Promise.all([
    n.open({
      eventId: "e",
      companyId: "c",
      conversationId: "a",
      url: "https://evil",
    }),
    n.open({ eventId: "e", companyId: "c", conversationId: "a" }),
  ]);
  expect(opened).toEqual([{ companyId: "c", conversationId: "a" }]);
  await expect(
    n.open({ eventId: "f", companyId: "foreign", conversationId: "a" }),
  ).rejects.toThrow();
  expect(authorized).toBe(1);
  const denied = new AuthorizedNotificationTarget(
    session,
    async () => {
      throw Error("Unavailable");
    },
    (target) => opened.push(target),
    () => 0,
  );
  await expect(
    denied.open({ eventId: "d", companyId: "c", conversationId: "private" }),
  ).rejects.toThrow();
  expect(opened).toHaveLength(1);
});

it("T026.03: resolves the event itself and opens nothing once it no longer resolves", async () => {
  const opened: unknown[] = [];
  const session = async () => ({ user: { id: "u" }, companies: [{ id: "c" }] });
  const targets: Record<string, unknown> = {
    e1: { companyId: "c", conversationId: "room", eventId: "e1", kind: "message_created", messageId: "m1" },
    e2: { companyId: "c", conversationId: "room", eventId: "e2", kind: "message_created", messageId: "m2", threadRootId: "root" },
    e3: { companyId: "c", conversationId: "other", eventId: "e3", kind: "message_created" },
  };
  let authorized = 0;
  const n = new AuthorizedNotificationTarget(
    session,
    async () => {
      authorized++;
    },
    (target) => opened.push(target),
    () => 0,
    undefined,
    async (_company, eventId) => (targets[eventId] as never) ?? null,
  );
  await n.open({ eventId: "e1", companyId: "c", conversationId: "room" });
  await n.open({ eventId: "e2", companyId: "c", conversationId: "room" });
  expect(opened).toEqual([
    { companyId: "c", conversationId: "room", messageId: "m1" },
    { companyId: "c", conversationId: "room", messageId: "root" },
  ]);
  // Removed or offboarded: the server answers 404 (null) and nothing opens.
  await expect(n.open({ eventId: "gone", companyId: "c", conversationId: "room" })).rejects.toThrow(
    "This is no longer there.",
  );
  // A hint whose room does not match the resolved event is refused.
  await expect(n.open({ eventId: "e3", companyId: "c", conversationId: "room" })).rejects.toThrow();
  expect(opened).toHaveLength(2);
  expect(authorized).toBe(0);
});

it("T036: a meeting reminder opens its meeting occurrence (re-resolved, never from the hint)", async () => {
  const opened: unknown[] = [];
  const n = new AuthorizedNotificationTarget(
    async () => ({ user: { id: "u" }, companies: [{ id: "c" }] }),
    async () => {},
    (target) => opened.push(target),
    () => 0,
    undefined,
    async (_company, eventId) =>
      eventId === "r1"
        ? { companyId: "c", conversationId: "room", eventId: "r1", meetingId: "meet-1", occurrenceId: "occ-2" }
        : { companyId: "c", conversationId: "room", eventId, meetingId: "meet-1" },
  );
  await n.open({ eventId: "r1", companyId: "c", conversationId: "room", meetingId: "forged" });
  // Without an occurrence the reminder falls back to the room.
  await n.open({ eventId: "r2", companyId: "c", conversationId: "room" });
  expect(opened).toEqual([
    { companyId: "c", conversationId: "room", meetingId: "meet-1", occurrenceId: "occ-2" },
    { companyId: "c", conversationId: "room" },
  ]);
});

it("routes an authorized waiting-room notice to the occurrence lobby", async () => {
  const opened: unknown[] = [];
  const n = new AuthorizedNotificationTarget(
    async () => ({ user: { id: "u" }, companies: [{ id: "c" }] }),
    async () => {},
    (target) => opened.push(target),
    () => 0, undefined,
    async () => ({ companyId: "c", conversationId: "room", eventId: "r", meetingId: "m", occurrenceId: "o", kind: "meeting_lobby" }),
  );
  await n.open({ eventId: "r", companyId: "c", conversationId: "room" });
  expect(opened).toEqual([{ companyId: "c", conversationId: "room", meetingId: "m", occurrenceId: "o", panel: "lobby" }]);
});
