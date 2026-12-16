import {
  NOTIFICATION_LEVELS,
  NOTIFICATION_REASONS,
  badgeCacheSize,
  badgeText,
  clearAllNotifications,
  dndUntil,
  isDndActive,
  levelLabels,
  notificationHash,
  notificationPaths,
  onBadgeChange,
  parseNotificationCenter,
  parsePushHint,
  parseRoomLevel,
  parseTarget,
  reasonLabels,
  recallBadge,
  rememberBadge,
} from "./notifications";

/** Shared T026 cases, run by the web and the mobile test suites. */
export function registerNotificationCases(it: any, expect: any) {
  it("labels every level and reason", () => {
    for (const level of NOTIFICATION_LEVELS) expect(levelLabels[level]).toBeTruthy();
    for (const reason of NOTIFICATION_REASONS) expect(reasonLabels[reason]).toBeTruthy();
  });

  it("parses the center defensively and never invents content", () => {
    const center = parseNotificationCenter({
      items: [
        { eventId: "e1", conversationId: "c1", kind: "message_created", reason: "mention", messageId: "m1", createdAt: "2026-12-16T10:00:00Z", read: false, body: "secret" },
        { eventId: "e2", conversationId: "c1", kind: "message_created", reason: "unknown_reason", createdAt: "2026-12-16T10:00:00Z" },
        { eventId: "", conversationId: "c1", reason: "mention", createdAt: "x" },
        "garbage",
      ],
      summary: { badge: 4.7, mentions: -1, capped: true },
      dnd: { enabled: true, active: true, until: "2026-12-16T11:00:00Z" },
    });
    expect(center.items).toEqual([
      { eventId: "e1", conversationId: "c1", kind: "message_created", reason: "mention", messageId: "m1", createdAt: "2026-12-16T10:00:00Z", read: false },
    ]);
    expect(center.summary).toEqual({ badge: 4, mentions: 0, capped: true });
    expect(center.dnd).toEqual({ enabled: true, active: true, until: "2026-12-16T11:00:00Z" });
    expect(parseNotificationCenter(null)).toEqual({ items: [], summary: { badge: 0, mentions: 0 }, dnd: { enabled: false, active: false } });
  });

  it("parses a room level, falling back to all", () => {
    expect(parseRoomLevel({ level: "mute", default: "all", explicit: true })).toEqual({ level: "mute", default: "all", explicit: true });
    expect(parseRoomLevel({ level: "loud" })).toEqual({ level: "all", default: "all", explicit: false });
  });

  it("ends a timed DND on time and treats an unreadable end as active", () => {
    const now = Date.parse("2026-12-16T10:00:00Z");
    expect(isDndActive({ enabled: false, active: false }, now)).toBe(false);
    expect(isDndActive({ enabled: true, active: true }, now)).toBe(true);
    expect(isDndActive({ enabled: true, active: true, until: "2026-12-16T09:59:59Z" }, now)).toBe(false);
    expect(isDndActive({ enabled: true, active: true, until: "2026-12-16T10:30:00Z" }, now)).toBe(true);
    expect(isDndActive({ enabled: true, active: true, until: "soon" }, now)).toBe(true);
    expect(dndUntil(60, now + 123)).toBe("2026-12-16T11:00:00Z");
  });

  it("formats badges", () => {
    expect([badgeText(0), badgeText(-3), badgeText(7), badgeText(99), badgeText(100)]).toEqual(["", "", "7", "99", "99+"]);
  });

  it("accepts only opaque ids from a push hint", () => {
    expect(parsePushHint({ eventId: "e1", companyId: "c1", conversationId: "r1", deviceId: "d1", title: "x", body: "y" })).toEqual({
      eventId: "e1",
      companyId: "c1",
      conversationId: "r1",
      deviceId: "d1",
    });
    expect(parsePushHint({ companyId: "c1" })).toBeNull();
    expect(parsePushHint({ eventId: "e".repeat(101), companyId: "c1" })).toBeNull();
  });

  it("routes a hint to a server-resolved Connect link, never straight into a room", () => {
    expect(notificationHash({ eventId: "e 1", companyId: "c1", conversationId: "r1" })).toBe("#connect?company=c1&notification=e+1");
    expect(notificationHash({ eventId: "e1", companyId: "c1", attentionId: "a1" })).toBe("#inbox");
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

  it("keeps the badge per server, company and user and clears it", () => {
    const a = { serverOrigin: "https://one.test", companyId: "a", userId: "u" };
    const b = { ...a, companyId: "b" };
    let changes = 0;
    const stop = onBadgeChange(() => changes++);
    rememberBadge(a, { badge: 2, mentions: 1 });
    expect(recallBadge(a)).toEqual({ badge: 2, mentions: 1 });
    expect(recallBadge(b)).toBeUndefined();
    clearAllNotifications();
    expect(badgeCacheSize()).toBe(0);
    expect(changes).toBe(2);
    stop();
  });
}
