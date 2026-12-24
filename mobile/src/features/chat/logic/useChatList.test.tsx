// @vitest-environment happy-dom
// U-CHAT-07: the list of chats. An unread number that is not known is never zero.
import { act, createElement, useEffect, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EMPTY_NAV } from "../../../../../shared/communication/spaces";
import { useChatList, type ChatListWorkspace } from "./useChatList";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  reload: vi.fn(async () => {}),
  toggleSection: vi.fn(async (_key: string, _collapsed: boolean) => {}),
}));
vi.mock("../../../client", () => ({ client: { request: env.request } }));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../../navStore", () => ({
  useConnectNav: () => ({ nav: EMPTY_NAV, reload: env.reload, toggleSection: env.toggleSection }),
}));
vi.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(() => effect(), [effect]),
}));

const chat = (id: string, title: string, kind: string) => ({ id, title, kind, public: false, archived: false });
const setError = vi.fn();
const refresh = vi.fn(async () => {});
const workspace = (role = "member") =>
  ({
    company: "c",
    foreground: true,
    session: { user: { id: "me" } },
    work: { me: { role }, people: [] },
    conversations: [chat("a", "Finance", "channel"), chat("b", "Site team", "group")],
    refresh,
    setError,
  }) as unknown as ChatListWorkspace;
let state: ReturnType<typeof useChatList>;
let root: Root;

function Probe({ w }: { w: ChatListWorkspace }) {
  const list = useChatList(w);
  useLayoutEffect(() => {
    state = list;
  });
  return null;
}
const render = (w = workspace()) => act(async () => root.render(createElement(Probe, { w })));
const rooms = () => state.items.flatMap((item) => (item.type === "room" ? [item.room.id] : []));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.request.mockResolvedValue({ conversations: [{ conversationId: "a", unread: 2 }] });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

it("keeps an unread number that is not known apart from zero", async () => {
  env.request.mockRejectedValue(new Error("Cannot reach the server."));
  await render();
  expect(state.attempted).toBe(true);
  expect(state.unread("a")).toBeUndefined();
  expect(state.unreadCount).toBe(0);
  expect(setError).toHaveBeenCalledWith("Cannot reach the server.");
  // A chat that may have unread messages stays under "Unread".
  await act(async () => state.setFilter("unread"));
  expect(state.found).toBe(2);
  env.request.mockResolvedValue({ conversations: [{ conversationId: "a", unread: 2 }] });
  await act(async () => state.refresh());
  expect(state.unread("a")).toBe(2);
  expect(state.unread("b")).toBe(0);
  expect(state.unreadCount).toBe(1);
  expect(rooms()).toEqual(["a"]);
});

it("finds chats by name and by kind, and shows all again", async () => {
  await render();
  await act(async () => state.setSearch("  SITE "));
  expect(rooms()).toEqual(["b"]);
  expect(state).toMatchObject({ found: 1, filtering: true });
  await act(async () => state.setFilter("channels"));
  expect(state.found).toBe(0);
  await act(async () => state.clearFilters());
  expect(state).toMatchObject({ search: "", filter: "all", filtering: false, found: 2 });
  await act(async () => state.setFilter("chats"));
  expect(rooms()).toEqual(["b"]);
});

it("reads the list once for two pulls, and says why it failed", async () => {
  let answer!: (error?: Error) => void;
  refresh.mockImplementationOnce(
    () => new Promise<void>((resolve, reject) => (answer = (error) => (error ? reject(error) : resolve()))),
  );
  await render();
  await act(async () => void state.refresh());
  expect(state.refreshing).toBe(true);
  await act(async () => void state.refresh());
  expect(refresh).toHaveBeenCalledOnce();
  await act(async () => answer(new Error("Try again.")));
  expect(state.refreshing).toBe(false);
  expect(setError).toHaveBeenCalledWith("Try again.");
});

it("drops an answer that comes after the page closed", async () => {
  let refuse!: (error: Error) => void;
  env.request.mockImplementation(() => new Promise((_resolve, reject) => (refuse = reject)));
  await render();
  await act(async () => root.unmount());
  await act(async () => refuse(new Error("Too late.")));
  expect(setError).not.toHaveBeenCalled();
  root = createRoot(document.createElement("div"));
});

it("closes a section on the server and lets a viewer start no chat", async () => {
  await render();
  expect(state.canStart).toBe(true);
  const section = state.items.find((item) => item.type === "section");
  if (section?.type !== "section") throw new Error("No section.");
  env.toggleSection.mockRejectedValueOnce(new Error("Not saved."));
  await act(async () => state.toggleSection(section.section));
  expect(env.toggleSection).toHaveBeenCalledWith(section.key, true);
  expect(setError).toHaveBeenCalledWith("Not saved.");
  await render(workspace("viewer"));
  expect(state.canStart).toBe(false);
});
