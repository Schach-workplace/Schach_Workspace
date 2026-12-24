// @vitest-environment happy-dom
// U-CHAT-07: the list of chats. An unread number that is not known is never zero.
import { act, createElement, useEffect, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EMPTY_NAV, type NavSnapshot } from "../../../../../shared/communication/spaces";
import { useChatList, type ChatListWorkspace } from "./useChatList";

const env = vi.hoisted(() => ({
  request: vi.fn(),
  reload: vi.fn(async () => {}),
  toggleSection: vi.fn(async (_key: string, _collapsed: boolean) => {}),
  nav: null as NavSnapshot | null,
  lease: null as unknown,
}));
vi.mock("../../../client", () => ({ client: { request: env.request } }));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => env.lease }));
vi.mock("../../../navStore", () => ({
  useConnectNav: () => ({ nav: env.nav ?? EMPTY_NAV, reload: env.reload, toggleSection: env.toggleSection }),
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
  env.nav = null;
  env.lease = null;
  env.request.mockReset();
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

// From here: the cases of the old list (ConnectList), M7-T21.4
const many = Array.from({ length: 130 }, (_, index) => chat(`room${index + 1}`, `Room ${index + 1}`, "group"));
const withChats = (conversations: unknown[]) => ({ ...workspace(), conversations }) as unknown as ChatListWorkspace;
const askedIds = (path: string) => decodeURIComponent(path.split("conversationIds=")[1]).split(",");

it("asks for the numbers of every chat, at most 100 at once", async () => {
  env.request.mockImplementation(async (path: string) => ({
    conversations: askedIds(path).map((conversationId) => ({ conversationId, unread: conversationId === "room125" ? 3 : 0 })),
  }));
  await render(withChats(many));
  const asked = env.request.mock.calls.map(([path]) => askedIds(path));
  expect(asked.map((ids) => ids.length)).toEqual([100, 30]);
  expect(new Set(asked.flat()).size).toBe(130);
  await act(async () => state.setFilter("unread"));
  expect(rooms()).toEqual(["room125"]);
  expect(state.unreadCount).toBe(1);
});

it("knows nothing about the chats of a failed question, and keeps them under Unread", async () => {
  env.request.mockImplementation(async (path: string) => {
    const ids = askedIds(path);
    if (ids.includes("room101")) throw new Error("Numbers not available.");
    return { conversations: ids.map((conversationId) => ({ conversationId, unread: 0 })) };
  });
  await render(withChats(many));
  expect(setError).toHaveBeenCalledWith("Numbers not available.");
  expect([state.unread("room100"), state.unread("room101")]).toEqual([0, undefined]);
  await act(async () => state.setFilter("unread"));
  expect(rooms()).toHaveLength(30);
  expect(rooms()).toContain("room101");
  expect(state.unreadCount).toBe(0);
});

it("says that the numbers are not read yet until the first answer", async () => {
  let answer!: (value: unknown) => void;
  env.request.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  await render();
  expect(state.attempted).toBe(false);
  await act(async () => answer({ conversations: [{ conversationId: "a", unread: 2 }] }));
  expect(state.attempted).toBe(true);
  expect(state.unread("a")).toBe(2);
});

/** A live connection that already saw `sync`, or nothing yet. */
function live(sync: unknown) {
  const listeners = new Set<(next: unknown) => void>();
  const release = vi.fn();
  env.lease = {
    connection: {
      sync,
      onSync: (listener: (next: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    release,
  };
  return {
    release,
    listeners,
    frame: (readRevision: number, receiptRevision: number) =>
      act(async () => listeners.forEach((tell) => tell({ readRevision, receiptRevision }))),
  };
}

it("asks again at once when this person reads on another device", async () => {
  const connection = live({ readRevision: 4, receiptRevision: 1 });
  await render();
  expect(state.unread("a")).toBe(2);
  expect(env.request).toHaveBeenCalledTimes(1);
  env.request.mockResolvedValue({ conversations: [{ conversationId: "a", unread: 0 }] });
  await connection.frame(5, 1);
  expect(env.request).toHaveBeenCalledTimes(2);
  expect(state.unread("a")).toBe(0);
  // Somebody else read a message of mine: my own numbers stay the same
  await connection.frame(5, 2);
  expect(env.request).toHaveBeenCalledTimes(2);
  await act(async () => root.unmount());
  expect(connection.listeners.size).toBe(0);
  expect(connection.release).toHaveBeenCalledOnce();
  root = createRoot(document.createElement("div"));
});

it("takes the first news of a new connection as a read", async () => {
  const connection = live(undefined);
  await render();
  await connection.frame(1, 0);
  expect(env.request).toHaveBeenCalledTimes(2);
  await connection.frame(1, 0);
  expect(env.request).toHaveBeenCalledTimes(2);
});

it("does not lose a read on another device while an older answer is on its way", async () => {
  const connection = live({ readRevision: 4, receiptRevision: 1 });
  let answer!: (value: unknown) => void;
  env.request.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  env.request.mockResolvedValue({ conversations: [] });
  await render();
  await connection.frame(5, 1);
  expect(env.request).toHaveBeenCalledTimes(1);
  await act(async () => answer({ conversations: [{ conversationId: "a", unread: 2 }] }));
  expect(env.request).toHaveBeenCalledTimes(2);
  expect(state.unread("a")).toBe(0);
});

it("puts favorites, spaces and sections in order, also a favorite that is not loaded yet", async () => {
  env.nav = {
    ...EMPTY_NAV,
    spaces: [{ id: "s1", name: "Project Alpha", kind: "project", position: 0 }],
    categories: [{ id: "k1", spaceId: "s1", name: "Design", position: 0 }],
    favorites: ["far"],
    favoriteRooms: [{ id: "far", kind: "channel", title: "Far away", public: true }],
  } as unknown as NavSnapshot;
  const news = { ...chat("news", "News", "channel"), spaceId: "s1" };
  await render(
    withChats([
      news,
      { ...chat("ui", "Screens", "channel"), spaceId: "s1", categoryId: "k1" },
      chat("group", "Delivery", "group"),
      chat("general", "General", "channel"),
    ]),
  );
  expect(rooms()).toEqual(["far", "news", "ui", "general", "group"]);
  expect(askedIds(env.request.mock.calls[0][0])).toContain("far");
  // The order did not load, for example from an older server: no chat is lost
  env.nav = null;
  await render(withChats([news, chat("group", "Delivery", "group")]));
  expect(rooms()).toEqual(["news", "group"]);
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
