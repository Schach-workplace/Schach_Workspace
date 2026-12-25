// @vitest-environment happy-dom
// Connect 2.0 T026 on mobile: the shared notification cases, the requests of
// the center (read, pause), the room level and the badge.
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
vi.mock("./realtime", () => ({ setRealtimeDnd: () => {} }));

import { appBadge } from "./appBadge";
import {
  loadNotificationCenter,
  loadRoomLevel,
  markNotificationsRead,
  notificationsChanged,
  saveRoomLevel,
  setDnd,
  useAppBadgeSync,
} from "./notifications";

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
  badges.length = 0;
});

it("reads the center, marks everything read and pauses alerts with or without an end", async () => {
  const center = await loadNotificationCenter("c1");
  expect(state.calls[0]).toMatchObject({ path: "/companies/c1/communication/notifications", method: "GET" });
  expect(center.items).toEqual([
    expect.objectContaining({ eventId: "event-1", conversationId: "room-1", reason: "mention", read: false }),
  ]);
  // The icon shows the user's total across companies, not this company's 2.
  expect(center.summary.total).toBe(5);

  await markNotificationsRead("c1");
  expect(state.calls.at(-1)).toEqual({
    path: "/companies/c1/communication/notifications/read",
    method: "POST",
    body: { all: true },
  });
  await markNotificationsRead("c1", ["event-1"]);
  expect(state.calls.at(-1)?.body).toEqual({ eventIds: ["event-1"] });

  await expect(setDnd("c1", true)).resolves.toMatchObject({ enabled: true, active: true });
  expect(state.calls.at(-1)).toEqual({
    path: "/companies/c1/communication/notifications/dnd",
    method: "PUT",
    body: { enabled: true },
  });
  await setDnd("c1", true, "2026-12-16T12:00:00Z");
  expect(state.calls.at(-1)?.body).toEqual({ enabled: true, until: "2026-12-16T12:00:00Z" });
});

it("reads and saves how loud one room is, and gives no level for a room that this person cannot read", async () => {
  await expect(loadRoomLevel("c1", "room-1")).resolves.toMatchObject({ level: "all", explicit: false });
  await expect(saveRoomLevel("c1", "room-1", "mute")).resolves.toMatchObject({ level: "mute", explicit: true });
  expect(state.calls.at(-1)).toEqual({
    path: "/companies/c1/conversations/room-1/notifications",
    method: "PUT",
    body: { level: "mute" },
  });
  state.roomStatus = 404;
  await expect(loadRoomLevel("c1", "room-1")).rejects.toMatchObject({ status: 404 });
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
