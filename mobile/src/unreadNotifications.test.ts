import { expect, it } from "vitest";
import { inboxIndicator } from "../../shared/workspaceNavigation";
import { unreadNotificationCount } from "../../shared/notificationHistory";
it("counts unread bootstrap notifications like the web Inbox badge", () => {
  expect(unreadNotificationCount(null)).toBe(0);
  expect(unreadNotificationCount({ tasks: [] })).toBe(0);
  expect(
    unreadNotificationCount({
      notifications: [
        { id: "a", read: false },
        { id: "b", read: true },
        { id: "c", read: false },
        null,
      ],
    }),
  ).toBe(2);
});
it("hides an empty badge and caps large counts", () => {
  expect(inboxIndicator(0)).toEqual({ label: "Inbox", badge: undefined });
  expect(inboxIndicator(1)).toEqual({ label: "Inbox, 1 unread notification", badge: 1 });
  expect(inboxIndicator(250)).toEqual({ label: "Inbox, 250 unread notifications", badge: "99+" });
});
