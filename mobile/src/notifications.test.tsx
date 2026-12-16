// @vitest-environment happy-dom
// Connect 2.0 T026 on mobile: the shared notification cases, the center
// panel (DND, mark read, reason-only items), the room level and the badge.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { registerNotificationCases } from "../../shared/communication/notifications.cases";

const state = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body?: unknown }[],
  dnd: { enabled: false, until: "", active: false },
  level: null as string | null,
  roomStatus: 200,
  total: 3,
}));
vi.mock("./client", () => ({
  client: {
    endpoint: "https://work.example",
    request: vi.fn(async (path: string, method = "GET", body?: unknown) => {
      state.calls.push({ path, method, body });
      if (path.endsWith("/dnd")) {
        const enabled = (body as { enabled: boolean }).enabled;
        state.dnd = { enabled, until: "", active: enabled };
        return { dnd: state.dnd };
      }
      if (path.endsWith("/conversations/room-1/notifications")) {
        if (state.roomStatus !== 200) throw Object.assign(Error("Not found"), { status: state.roomStatus });
        if (method === "PUT") {
          const level = (body as { level: string }).level;
          state.level = level === "default" ? null : level;
        }
        return { level: state.level ?? "all", default: "all", explicit: state.level !== null };
      }
      if (path.endsWith("/communication/notifications/summary")) return { badge: 1, mentions: 0, total: state.total };
      if (path.endsWith("/communication/notifications"))
        return {
          items: [
            {
              eventId: "event-1",
              conversationId: "room-1",
              kind: "message_created",
              reason: "mention",
              messageId: "m1",
              createdAt: "2026-12-16T10:00:00Z",
              read: false,
            },
          ],
          summary: { badge: 2, mentions: 1, total: 5, capped: false },
          dnd: state.dnd,
        };
      return {};
    }),
  },
}));
const realtime = vi.hoisted(() => ({ dnd: [] as [string, boolean][] }));
vi.mock("./realtime", () => ({
  setRealtimeDnd: (company: string, dnd: boolean) => realtime.dnd.push([company, dnd]),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, busy, selected }: { title: string; onPress: () => void; busy?: boolean; selected?: boolean }) =>
    createElement("button", { onClick: onPress, disabled: busy, "aria-pressed": selected }, title),
}));

import { appBadge, shownAppBadge } from "./appBadge";
import NotificationCenterPanel from "./NotificationCenterPanel";
import { notificationsChanged, useAppBadgeSync } from "./notifications";
import RoomNotificationSettings from "./RoomNotificationSettings";

registerNotificationCases(it, expect);

const badges: number[] = [];
appBadge.set = async (n: number) => {
  badges.push(n);
};

let root: Root | null = null;
let host: HTMLElement;
async function mount(element: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  await act(async () => {});
}
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  state.calls = [];
  state.dnd = { enabled: false, until: "", active: false };
  state.level = null;
  state.roomStatus = 200;
  state.total = 3;
  realtime.dnd = [];
  badges.length = 0;
});
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);

it("shows reason-only items, sets the app badge and projects DND into presence", async () => {
  const onOpen = vi.fn();
  await mount(
    createElement(NotificationCenterPanel, {
      company: "c1",
      userId: "u1",
      enabled: true,
      roomName: (id: string) => (id === "room-1" ? "Design" : undefined),
      onOpen,
    }),
  );
  expect(state.calls[0]).toMatchObject({ path: "/companies/c1/communication/notifications", method: "GET" });
  // The icon shows the user's total across companies, not this company's 2.
  expect(badges).toEqual([5]);
  expect(shownAppBadge()).toBe(5);
  expect(realtime.dnd).toEqual([["c1", false]]);
  const item = [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Mentioned you in Design"))!;
  await act(async () => item.click());
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ eventId: "event-1" }));

  await act(async () => button("Pause until I resume")!.click());
  expect(state.calls.some((c) => c.path === "/companies/c1/communication/notifications/dnd" && c.method === "PUT")).toBe(true);
  expect(realtime.dnd.at(-1)).toEqual(["c1", true]);
  expect(host.textContent).toContain("paused until you resume");
  await act(async () => button("Mark all as read")!.click());
  expect(state.calls).toContainEqual({
    path: "/companies/c1/communication/notifications/read",
    method: "POST",
    body: { all: true },
  });
});

it("loads nothing while the app is in the background", async () => {
  await mount(
    createElement(NotificationCenterPanel, {
      company: "c1",
      userId: "u1",
      enabled: false,
      roomName: () => undefined,
      onOpen: vi.fn(),
    }),
  );
  expect(state.calls).toEqual([]);
});

it("chooses a room level and hides it for a room that is no longer readable", async () => {
  await mount(createElement(RoomNotificationSettings, { company: "c1", conversationId: "room-1" }));
  expect(button("Default (All messages)")!.getAttribute("aria-pressed")).toBe("true");
  await act(async () => button("Muted (personal mentions only)")!.click());
  expect(state.calls.at(-1)).toEqual({
    path: "/companies/c1/conversations/room-1/notifications",
    method: "PUT",
    body: { level: "mute" },
  });
  expect(button("Muted (personal mentions only)")!.getAttribute("aria-pressed")).toBe("true");
  act(() => root?.unmount());
  host.remove();
  state.roomStatus = 404;
  await mount(createElement(RoomNotificationSettings, { company: "c1", conversationId: "room-1" }));
  expect(host.textContent).toBe("");
});

it("keeps the icon badge in sync from any screen: foreground, reads and new notifications", async () => {
  function Sync({ foreground }: { foreground: boolean }) {
    useAppBadgeSync("c1", "u1", foreground);
    return null;
  }
  await mount(createElement(Sync, { foreground: false }));
  expect(state.calls).toEqual([]);
  await act(async () => root!.render(createElement(Sync, { foreground: true })));
  expect(state.calls.at(-1)).toMatchObject({ path: "/companies/c1/communication/notifications/summary", method: "GET" });
  expect(badges.at(-1)).toBe(3);
  // A room read on this device (NativeConversation) or an arriving push.
  state.total = 1;
  await act(async () => notificationsChanged());
  expect(badges.at(-1)).toBe(1);
  // Back in the background: no more requests.
  await act(async () => root!.render(createElement(Sync, { foreground: false })));
  const calls = state.calls.length;
  await act(async () => notificationsChanged());
  expect(state.calls.length).toBe(calls);
});
