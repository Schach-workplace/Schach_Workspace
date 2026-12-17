import {
  NOTIFICATION_LEVELS,
  NOTIFICATION_REASONS,
  badgeText,
  dndUntil,
  levelLabels,
  notificationPaths,
  parseNotificationCenter,
  parseRoomLevel,
  parseTarget,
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
