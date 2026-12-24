import {
  NOTIFICATION_LEVELS,
  NOTIFICATION_REASONS,
  badgeText,
  dndUntil,
  itemReason,
  levelLabels,
  notificationPaths,
  parseAlertPreview,
  parseNotificationCenter,
  parseRoomLevel,
  parseTarget,
  parseWorkTarget,
  reasonLabels,
} from "./notifications";

/** Shared T026 cases, run by the web and the mobile test suites. */
export function registerNotificationCases(it: any, expect: any) {
  it("labels every level, the implicit default and every reason", () => {
    for (const level of NOTIFICATION_LEVELS) expect(levelLabels[level]).toBeTruthy();
    expect(levelLabels.implicit).toBeTruthy();
    for (const reason of NOTIFICATION_REASONS) expect(reasonLabels[reason]).toBeTruthy();
  });

  it("parses the center defensively and never invents content", () => {
    const center = parseNotificationCenter({
      items: [
        { eventId: "e1", conversationId: "c1", kind: "message_created", reason: "mention", messageId: "m1", createdAt: "2026-12-16T10:00:00Z", read: false, body: "secret" },
        { eventId: "e2", conversationId: "c1", kind: "message_created", reason: "unknown_reason", createdAt: "2026-12-16T10:00:00Z" },
        { eventId: "", conversationId: "c1", reason: "mention", createdAt: "x" },
        { eventId: "e3", conversationId: "c1", kind: "message_created", reason: "message", automated: true, createdAt: "2026-12-16T10:00:00Z", read: true },
        "garbage",
      ],
      summary: { badge: 4.7, mentions: -1, total: 9, capped: true },
      dnd: { enabled: true, active: true, until: "2026-12-16T11:00:00Z" },
    });
    expect(center.items).toEqual([
      { eventId: "e1", conversationId: "c1", kind: "message_created", reason: "mention", messageId: "m1", createdAt: "2026-12-16T10:00:00Z", read: false },
      { eventId: "e3", conversationId: "c1", kind: "message_created", reason: "message", automated: true, createdAt: "2026-12-16T10:00:00Z", read: true },
    ]);
    expect(center.summary).toEqual({ badge: 4, mentions: 0, total: 9, capped: true });
    expect(center.dnd).toEqual({ enabled: true, active: true, until: "2026-12-16T11:00:00Z" });
    expect(parseNotificationCenter(null)).toEqual({
      items: [],
      summary: { badge: 0, mentions: 0, total: 0 },
      dnd: { enabled: false, active: false },
    });
  });

  it("lists a missed call once, as missed", () => {
    const call = (eventId: string, kind: string, reason: string, callId: string) => ({ eventId, conversationId: "c1", kind, reason, callId, createdAt: "2026-12-16T10:00:00Z", read: false });
    const { items } = parseNotificationCenter({
      items: [call("e2", "call_missed", "call_missed", "k1"), call("e1", "call_started", "call", "k1"), call("e0", "call_started", "call", "k0")],
    });
    expect(items).toEqual([
      { eventId: "e2", conversationId: "c1", kind: "call_missed", reason: "call", callId: "k1", createdAt: "2026-12-16T10:00:00Z", read: false },
      { eventId: "e0", conversationId: "c1", kind: "call_started", reason: "call", callId: "k0", createdAt: "2026-12-16T10:00:00Z", read: false },
    ]);
    expect(items.map(itemReason)).toEqual(["Missed call", "Called"]);
  });

  it("parses the words of an alert and drops what it does not know", () => {
    const base = { companyId: "c1", eventId: "e1", kind: "message_created", general: "3 new messages", title: "Design" };
    expect(parseAlertPreview({ ...base, type: "message", count: 3, text: "Hello", showDetails: true, actions: ["reply", "launch"], other: "x" })).toEqual({
      ...base, type: "message", count: 3, text: "Hello", showDetails: true, actions: ["reply"], group: false, automated: false, waitingGuest: false,
    });
    expect(parseAlertPreview({ ...base, type: "unknown" })).toBeNull();
    expect(parseAlertPreview(null)).toBeNull();
    expect(parseWorkTarget({ companyId: "c1", eventId: "a1", notificationId: "n1", taskId: "t1", expenseId: "" })).toEqual({ companyId: "c1", eventId: "a1", notificationId: "n1", taskId: "t1" });
    expect(parseWorkTarget({ companyId: "c1", eventId: "e1", conversationId: "r1" })).toBeNull();
    expect(notificationPaths.preview("c/1", "e?1")).toBe("/companies/c%2F1/communication/notifications/e%3F1/preview");
  });

  it("parses a room level and the implicit default, falling back to all", () => {
    expect(parseRoomLevel({ level: "mute", default: "all", explicit: true })).toEqual({ level: "mute", default: "all", explicit: true });
    expect(parseRoomLevel({ level: "implicit", default: "implicit", explicit: false })).toEqual({ level: "implicit", default: "implicit", explicit: false });
    expect(parseRoomLevel({ level: "loud" })).toEqual({ level: "all", default: "all", explicit: false });
  });

  it("writes DND end times in whole seconds", () => {
    const now = Date.parse("2026-12-16T10:00:00Z");
    expect(dndUntil(60, now + 123)).toBe("2026-12-16T11:00:00Z");
  });

  it("formats badges", () => {
    expect([badgeText(0), badgeText(-3), badgeText(7), badgeText(99), badgeText(100)]).toEqual(["", "", "7", "99", "99+"]);
  });

  it("parses a server-resolved target and nothing else", () => {
    expect(parseTarget({ companyId: "c1", conversationId: "r1", eventId: "e1", messageId: "m1", threadRootId: "t1" })).toEqual({
      companyId: "c1",
      conversationId: "r1",
      eventId: "e1",
      messageId: "m1",
      threadRootId: "t1",
    });
    expect(parseTarget({ companyId: "c1" })).toBeNull();
    expect(notificationPaths.target("c/1", "e?1")).toBe("/companies/c%2F1/communication/notifications/e%3F1/target");
  });
}
