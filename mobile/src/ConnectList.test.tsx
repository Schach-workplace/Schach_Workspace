// @vitest-environment happy-dom
import { act, createElement, Children, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import ConnectList from "./ConnectList";
import ChannelDetails from "./ChannelDetails";
import { clearNavCache } from "../../shared/communication/spaces";
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
function container({ children }: any) {
  for (const child of Children.toArray(children))
    if (
      (typeof child === "string" && child !== "") ||
      typeof child === "number"
    )
      throw Error("Raw native container text: " + JSON.stringify(child));
  return createElement("div", {}, children);
}
// T020: the invitee's inbox has its own tests (RoomMembership.test.tsx); here
// it only has to be placed in the list with the signed-in company and user.
vi.mock("./RoomMembership", () => ({
  RoomInvitationsInbox: ({ company, user }: { company: string; user: string }) =>
    createElement("div", { "data-room-invitations": `${company}:${user}` }),
}));
vi.mock("./client", () => ({
  client: {
    generation: 0,
    endpoint: "https://server.test",
    request: (path: string, method?: string, body?: unknown) =>
      method ? ws.request(path, method, body) : ws.request(path),
    // T027: the list asks whether scheduled send is offered (here: not).
    requestCapabilities: async () => ({ messageFormats: [] }),
    requestSearch: (path: string) => ws.request(path),
  },
}));
const rt = vi.hoisted(() => ({
  lease: null as null | {
    connection: { sync?: unknown; onSync: (listener: (sync: unknown) => void) => () => void };
    release: () => void;
  },
  sync: null as null | ((sync: unknown) => void),
  released: 0,
}));
vi.mock("./realtime", () => ({ acquireRealtime: () => rt.lease }));
const ws = vi.hoisted(() => ({
  request: async (_path: string, _method?: string, _body?: unknown): Promise<unknown> => ({
    conversations: [],
  }),
  refresh: (() => Promise.resolve()) as () => Promise<void>,
  conversations: [] as any[],
  focused: true,
  selected: vi.fn(),
  setError: (() => {}) as (message: string) => void,
}));
vi.mock("./Workspace", () => {
  const setError = (message: string) => ws.setError(message);
  return {
    Page: container,
    useWorkspace: () => ({
      refresh: () => ws.refresh(),
      company: "c",
      foreground: true,
      session: { user: { id: "u" } },
      conversations: ws.conversations,
      select: ws.selected,
      work: {
        me: { role: "admin" },
        people: [{ id: "v", name: "Sam", active: true, role: "admin" }],
      },
      setError,
    }),
  };
});
const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("expo-router", () => ({
  router: { push: nav.push },
  useFocusEffect: (effect: () => void | (() => void)) => {
    const focused = ws.focused;
    useEffect(() => (focused ? effect() : undefined), [effect, focused]);
  },
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ children, footer }: any) => container({ children: [children, footer] }),
  PersonAvatar: () => null,
  Action: ({ title, onPress }: any) =>
    createElement("button", { onClick: onPress }, title),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: container,
  Pressable: ({ children, onPress, accessibilityLabel }: any) =>
    createElement(
      "button",
      { onClick: onPress, "aria-label": accessibilityLabel },
      children,
    ),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      onInput: (e: any) => onChangeText(e.target.value),
    }),
  FlatList: ({
    refreshControl,
    data,
    renderItem,
    ListHeaderComponent,
    ListFooterComponent,
  }: any) =>
    createElement(
      "div",
      { "data-list": "conversations" },
      refreshControl,
      ListHeaderComponent,
      ...data.map((item: any) => renderItem({ item })),
      ListFooterComponent,
    ),
  RefreshControl: ({ onRefresh, refreshing }: any) =>
    createElement(
      "button",
      { onClick: onRefresh, "data-refreshing": String(refreshing) },
      "Pull to refresh",
    ),
}));
it("renders direct, group and channel creation without raw native text children", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ConnectList />));
  const click = async (label: string) =>
    act(async () => {
      const b = [...host.querySelectorAll("button")].find(
        (b) => b.textContent === label,
      );
      expect(b).toBeTruthy();
      b!.click();
    });
  // T020: pending room invitations sit at the top of the list.
  expect(host.querySelector('[data-room-invitations="c:u"]')).toBeTruthy();
  await click("New conversation");
  for (const kind of ["Group", "Channel", "Direct message"]) {
    const button = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.toLowerCase() === kind.toLowerCase(),
    );
    expect(button).toBeTruthy();
    await act(async () => button!.click());
  }
  await act(async () => root.unmount());
});
it("links the read-only Overview and Workload screens for the current company", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ConnectList />));
  for (const [label, pathname] of [
    ["Overview", "/overview"],
    ["Workload", "/workload"],
  ]) {
    const b = [...host.querySelectorAll("button")].find(
      (b) => b.textContent === label,
    );
    expect(b).toBeTruthy();
    await act(async () => b!.click());
    expect(nav.push).toHaveBeenLastCalledWith({
      pathname,
      params: { company: "c" },
    });
  }
  await act(async () => root.unmount());
});
it("pull-to-refresh reloads the conversation list through the workspace and surfaces failures", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  let finish: () => void = () => {};
  const refresh = vi.fn(
    () => new Promise<void>((resolve) => (finish = resolve)),
  );
  ws.refresh = refresh;
  await act(async () => root.render(<ConnectList />));
  const pull = () =>
    [...host.querySelectorAll("button")].find(
      (b) => b.textContent === "Pull to refresh",
    )!;
  await act(async () => pull().click());
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(pull().dataset.refreshing).toBe("true");
  // A second pull while one is running does not start another reload.
  await act(async () => pull().click());
  expect(refresh).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(pull().dataset.refreshing).toBe("false");
  const setError = vi.fn();
  ws.setError = setError;
  ws.refresh = vi.fn(async () => {
    throw Error("Company access is unavailable.");
  });
  await act(async () => pull().click());
  expect(setError).toHaveBeenCalledWith("Company access is unavailable.");
  expect(pull().dataset.refreshing).toBe("false");
  await act(async () => root.unmount());
});

it("recovers from an empty filter and opens the current company's conversation", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  ws.conversations = [{ id: "private-dm", kind: "dm", peerId: "v" }];
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ConnectList />));
  const button = (title: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === title)!;
  await act(async () => button("Unread").click());
  expect(host.textContent).toContain("No matching conversations");
  expect(host.textContent).toContain(
    "Try another name or show all conversations.",
  );
  await act(async () => button("Clear filters").click());
  expect(host.textContent).not.toContain("No matching conversations");
  const dm = host.querySelector(
    'button[aria-label="Sam, Direct message"]',
  )! as HTMLButtonElement;
  expect(dm).toBeTruthy();
  await act(async () => dm.click());
  expect(ws.selected).toHaveBeenLastCalledWith("private-dm");
  expect(nav.push).toHaveBeenLastCalledWith({
    pathname: "/chat/[id]",
    params: { id: "private-dm", company: "c", messageId: undefined },
  });
  await act(async () => root.unmount());
  ws.conversations = [];
});

it("keeps discovery controls and secondary navigation inside the scrollable conversation list", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div"),
    root = createRoot(host);
  try {
    await act(async () => root.render(<ConnectList />));
    const list = host.querySelector('[data-list="conversations"]')!;
    expect(
      list.querySelector('input[aria-label="Filter conversations"]'),
    ).toBeTruthy();
    expect(list.textContent).toContain("Search & saved messages");
  } finally {
    await act(async () => root.unmount());
  }
});

it("shows the sent message preview and refreshes unread counts on returning to Chats", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const previous = ws.request;
  ws.conversations = [
    { id: "dm", kind: "dm", peerId: "v" },
    { id: "group", kind: "group", title: "Delivery" },
    { id: "bot", kind: "group", title: "Intake" },
  ];
  let unread = 1;
  ws.request = vi.fn(async () => ({
    conversations: [
      { conversationId: "dm", unread: 0, latestSenderId: "u", latestText: "Sent the checklist" },
      { conversationId: "bot", unread: 0, latestSenderId: "u", latestText: "Request received", latestAutomation: { workflowId: "wfl", workflowName: "Intake" } },
      { conversationId: "group", unread, latestSenderId: "v", latestText: "Ready to review" },
    ],
  }));
  try {
    await act(async () => root.render(<ConnectList />));
    expect(host.querySelector('[aria-label="Sam, You: Sent the checklist"]')).toBeTruthy();
    expect(host.querySelector('[aria-label="Delivery, 1 unread message, Ready to review"]')).toBeTruthy();
    // T050: a workflow's message is never previewed as "You:".
    expect(host.querySelector('[aria-label="Intake, Automated: Request received"]')).toBeTruthy();
    ws.focused = false;
    await act(async () => root.render(<ConnectList />));
    unread = 0;
    ws.focused = true;
    await act(async () => root.render(<ConnectList />));
    expect(host.querySelector('[aria-label="Delivery, Ready to review"]')).toBeTruthy();
    expect(host.textContent).not.toContain("with unread messages");
  } finally {
    ws.focused = true;
    ws.conversations = [];
    ws.request = previous;
    await act(async () => root.unmount());
  }
});

it("shows a pending message search until a failure can be retried for the same query", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const previousRequest = ws.request;
  let rejectSearch: (error: Error) => void = () => {};
  let searchesStarted = 0;
  const request = vi.fn(async (path: string) => {
    if (path.endsWith("/communication/attention")) return { conversations: [] };
    if (path.includes("/connect/v2/nav")) return {};
    if (++searchesStarted === 1) {
      return new Promise<never>((_resolve, reject) => {
        rejectSearch = reject;
      });
    }
    return {
      rooms: [],
      results: [
        { id: "m", conversationId: "chat", senderId: "v", body: "Recovered result", hasFile: false },
      ],
    };
  });
  ws.request = request;
  const press = async (title: string) => {
    const action = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === title,
    );
    expect(action).toBeTruthy();
    await act(async () => action!.click());
  };
  try {
    await act(async () => root.render(<ConnectList />));
    await press("Search & saved messages");
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="Search authorized messages"]',
    )!;
    await act(async () => {
      input.value = "result";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press("Search");
    expect(host.textContent).toContain("Checking messages…");
    expect(host.textContent).not.toContain("No accessible messages.");
    await act(async () => rejectSearch(new Error("Network unavailable")));
    expect(host.textContent).toContain("Network unavailable");
    await press("Retry message search");
    const searches = request.mock.calls.filter(([path]) => path.includes("?q="));
    expect(searches).toEqual([
      ["/companies/c/connect/v2/search/messages?q=result"],
      ["/companies/c/connect/v2/search/messages?q=result"],
    ]);
    expect(host.textContent).toContain("Recovered result");
  } finally {
    ws.request = previousRequest;
    await act(async () => root.unmount());
  }
});

it("pages message results with highlighted snippets, finds rooms and people, and falls back on older servers", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const previousRequest = ws.request;
  let v2 = true;
  const request = vi.fn(async (path: string): Promise<unknown> => {
    if (path.endsWith("/communication/attention")) return { conversations: [] };
    if (path.includes("/connect/v2/nav")) return {};
    if (path.includes("/connect/v2/search/") && !v2)
      throw Object.assign(new Error("Not found"), { status: 404, code: "" });
    if (path.includes("/search/messages") && path.includes("cursor=c1"))
      return { rooms: [], results: [{ id: "m2", conversationId: "chat", senderId: "v", body: "second comet page", hasFile: false }] };
    if (path.includes("/search/messages"))
      return {
        rooms: [],
        nextCursor: "c1",
        results: [{ id: "m1", conversationId: "chat", senderId: "v", body: "**Comet** <img src=x> launch", format: "connect.rich.v1", hasFile: false }],
      };
    if (path.includes("/search/rooms"))
      return { rooms: [{ id: "r1", title: "Comet launch", kind: "channel", public: true, archived: false, joined: false }] };
    if (path.includes("/search/people")) return { people: [{ id: "v", name: "Sam", title: "Lead" }] };
    if (path.includes("/communication/search?q="))
      return { messages: [{ id: "old", conversationId: "chat", body: "legacy comet" }] };
    return {};
  });
  ws.request = request;
  const press = async (title: string) => {
    const action = [...host.querySelectorAll("button")].find((b) => b.textContent === title);
    expect(action, title).toBeTruthy();
    await act(async () => action!.click());
  };
  const type = async (label: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    await act(async () => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  try {
    await act(async () => root.render(<ConnectList />));
    await press("Search & saved messages");
    await type("Search authorized messages", "comet");
    await press("Search");
    // Markup never reaches the snippet; the match is a nested text node.
    expect(host.textContent).toContain("Comet <img src=x> launch");
    expect(host.textContent).not.toContain("**");
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain("Search results · 1+");
    await press("Load more results");
    expect(host.textContent).toContain("second comet page");
    expect(host.textContent).toContain("Search results · 2");
    expect(request.mock.calls.map(([p]) => p)).toContain("/companies/c/connect/v2/search/messages?q=comet&cursor=c1");

    await press("Rooms");
    await type("Search rooms", "comet");
    await press("Search");
    expect(host.textContent).toContain("Public channel · Not joined");
    await press("People");
    await type("Search people", "sa");
    await press("Search");
    expect(host.textContent).toContain("Lead · Find their messages");

    await press("Messages");
    v2 = false;
    await type("Search authorized messages", "comet");
    await press("Search");
    expect(host.textContent).toContain("legacy comet");
    expect(host.textContent).toContain("This server shows the first 100 matches.");
    await type("Search authorized messages", "comet has:file");
    await press("Search");
    expect(host.textContent).toContain("This server supports word search only");
  } finally {
    ws.request = previousRequest;
    await act(async () => root.unmount());
  }
});

const rooms = Array.from({ length: 130 }, (_, i) => ({
  id: "room" + String(i + 1).padStart(3, "0"),
  kind: "group",
  title: "Room " + (i + 1),
}));
const batch = (path: string) =>
  decodeURIComponent(path.split("conversationIds=")[1] ?? "").split(",").filter(Boolean);
async function renderRooms(request: (path: string) => Promise<unknown>) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const previous = { request: ws.request, setError: ws.setError };
  ws.conversations = rooms;
  ws.request = request;
  await act(async () => root.render(<ConnectList />));
  const press = async (title: string) => {
    const b = [...host.querySelectorAll("button")].find((b) => b.textContent === title);
    expect(b).toBeTruthy();
    await act(async () => b!.click());
  };
  const labels = () =>
    [...host.querySelectorAll("button[aria-label]")].map((b) => b.getAttribute("aria-label")!);
  const done = async () => {
    Object.assign(ws, previous, { conversations: [] });
    await act(async () => root.unmount());
  };
  return { host, press, labels, done };
}

it("loads unread counts for every loaded room beyond the first 100 (T009.01)", async () => {
  const request = vi.fn(async (path: string) => ({
    conversations: batch(path).map((conversationId) => ({
      conversationId,
      unread: conversationId === "room125" ? 3 : 0,
    })),
  }));
  const view = await renderRooms(request);
  try {
    const asked = request.mock.calls.map(([path]) => batch(path));
    expect(asked.flat()).toHaveLength(130);
    expect(Math.max(...asked.map((ids) => ids.length))).toBeLessThanOrEqual(100);
    await view.press("Unread");
    expect(view.labels().filter((l) => l.startsWith("Room "))).toEqual([
      "Room 125, 3 unread messages, Private group",
    ]);
  } finally {
    await view.done();
  }
});

it("does not announce counts as unavailable before the first summary answers (T009 minor)", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const previous = ws.request;
  ws.conversations = [{ id: "group", kind: "group", title: "Delivery" }];
  let answer!: (value: unknown) => void;
  ws.request = () => new Promise((resolve) => (answer = resolve));
  try {
    await act(async () => root.render(<ConnectList />));
    expect(host.querySelector('[aria-label="Delivery, Private group"]')).toBeTruthy();
    expect(host.innerHTML).not.toContain("unread count unavailable");
    await act(async () => answer({ conversations: [{ conversationId: "group", unread: 2 }] }));
    expect(host.querySelector('[aria-label="Delivery, 2 unread messages, Private group"]')).toBeTruthy();
  } finally {
    ws.conversations = [];
    ws.request = previous;
    await act(async () => root.unmount());
  }
});

async function renderSyncedList(baseline: unknown) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const previous = ws.request;
  ws.conversations = [{ id: "group", kind: "group", title: "Delivery" }];
  const state = { unread: 2 };
  const request = vi.fn(async () => ({ conversations: [{ conversationId: "group", unread: state.unread }] }));
  ws.request = request;
  rt.released = 0;
  rt.lease = {
    connection: {
      sync: baseline,
      onSync: (listener) => {
        rt.sync = listener;
        return () => {
          rt.sync = null;
        };
      },
    },
    release: () => {
      rt.released++;
    },
  };
  await act(async () => root.render(<ConnectList />));
  expect(host.querySelector('[aria-label="Delivery, 2 unread messages, Private group"]')).toBeTruthy();
  return {
    host,
    state,
    request,
    frame: (sync: unknown) => act(async () => rt.sync?.(sync)),
    async done() {
      ws.conversations = [];
      ws.request = previous;
      await act(async () => root.unmount());
      expect(rt.sync).toBeNull();
      expect(rt.released).toBe(1);
      rt.lease = null;
    },
  };
}

it("refreshes unread counts when another device of this user reads, on a reused socket (T017.04)", async () => {
  // The shared socket lingered after a release and already saw revision 4:
  // that is the baseline, so the very next read frame refetches at once.
  const view = await renderSyncedList({ readRevision: 4, receiptRevision: 1 });
  try {
    const calls = view.request.mock.calls.length;
    // The web read: the first frame this list sees is a real change.
    view.state.unread = 0;
    await view.frame({ readRevision: 5, receiptRevision: 1 });
    expect(view.request.mock.calls.length).toBe(calls + 1);
    expect(view.host.querySelector('[aria-label="Delivery, Private group"]')).toBeTruthy();
    // Receipt changes alone do not move unread counts.
    await view.frame({ readRevision: 5, receiptRevision: 2 });
    expect(view.request.mock.calls.length).toBe(calls + 1);
  } finally {
    await view.done();
  }
});

it("treats the first frame without a baseline as a read (a user's first read ever) (T017.04)", async () => {
  const view = await renderSyncedList(undefined);
  try {
    const calls = view.request.mock.calls.length;
    view.state.unread = 0;
    await view.frame({ readRevision: 1, receiptRevision: 0 });
    expect(view.request.mock.calls.length).toBe(calls + 1);
    expect(view.host.querySelector('[aria-label="Delivery, Private group"]')).toBeTruthy();
    // The same revision again is not a change.
    await view.frame({ readRevision: 1, receiptRevision: 0 });
    expect(view.request.mock.calls.length).toBe(calls + 1);
  } finally {
    await view.done();
  }
});

it("keeps rooms with unknown counts in the unread filter without announcing zero (T009.03)", async () => {
  const setError = vi.fn();
  ws.setError = setError;
  const view = await renderRooms(async (path: string) => {
    const ids = batch(path);
    if (ids.includes("room101")) throw Error("Summaries unavailable");
    return { conversations: ids.map((conversationId) => ({ conversationId, unread: 0 })) };
  });
  try {
    expect(setError).toHaveBeenCalledWith("Summaries unavailable");
    await view.press("Unread");
    const shown = view.labels().filter((l) => l.startsWith("Room "));
    expect(shown).toHaveLength(30);
    expect(shown[0]).toBe("Room 101, unread count unavailable, Private group");
    expect(view.host.textContent).not.toContain("with unread messages");
  } finally {
    await view.done();
  }
});

// T019: spaces, categories, favorites and collapsible sections on mobile,
// in the shared order (shared/communication/spaces.ts).
const filterTabs = ["All", "Unread", "Chats", "Channels"];
const navLabels = (host: HTMLElement) =>
  [...host.querySelectorAll("button[aria-label]")]
    .map((b) => b.getAttribute("aria-label")!)
    .filter((l) => !filterTabs.includes(l));
async function renderNav() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const previous = ws.request;
  ws.conversations = [
    { id: "dm", kind: "dm", peerId: "v", title: "", public: false },
    { id: "group", kind: "group", title: "Delivery", public: false },
    { id: "general", kind: "channel", title: "general", public: true },
    { id: "news", kind: "channel", title: "News", public: true, postingPolicy: "announcement", spaceId: "s1" },
    { id: "ui", kind: "channel", title: "UI", public: false, spaceId: "s1", categoryId: "k1", topic: "Screens" },
  ];
  const calls: { path: string; method?: string; body?: unknown }[] = [];
  const request = vi.fn(async (path: string, method?: string, body?: unknown) => {
    calls.push({ path, method, body });
    if (path.endsWith("/connect/v2/nav"))
      return {
        spaces: [{ id: "s1", name: "Project Alpha", kind: "project", position: 0, canCreateChannel: true }],
        categories: [{ id: "k1", spaceId: "s1", name: "Design", position: 0 }],
        favorites: ["general"],
        collapsed: [],
        canCreateSpace: false,
      };
    if (path.endsWith("/conversations") && method === "POST") return { id: "created" };
    return { conversations: [] };
  });
  ws.request = request;
  await act(async () => root.render(<ConnectList />));
  const labels = () => navLabels(host);
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === text || b.getAttribute("aria-label") === text);
  return {
    host,
    calls,
    labels,
    button,
    async done() {
      ws.request = previous;
      ws.conversations = [];
      clearNavCache();
      await act(async () => root.unmount());
    },
  };
}

it("groups rooms into favorites, spaces, categories, channels, groups and direct messages (T019.01/.04)", async () => {
  const view = await renderNav();
  try {
    expect(view.labels()).toEqual([
      "Favorites, 1 conversation",
      "general, Standard channel",
      "Project Alpha, 2 conversations",
      "News, Announcement channel",
      "Design, 1 conversation",
      "UI, Screens",
      "Groups, 1 conversation",
      "Delivery, Private group",
      "Direct messages, 1 conversation",
      "Sam, Direct message",
    ]);
  } finally {
    await view.done();
  }
});

it("collapses a section through the navigation preference and expands everything while filtering (T019.04)", async () => {
  const view = await renderNav();
  try {
    await act(async () => view.button("Project Alpha, 2 conversations")!.click());
    expect(view.calls.at(-1)).toEqual({
      path: "/companies/c/connect/v2/nav/sections",
      method: "PUT",
      body: { key: "space:s1", collapsed: true },
    });
    expect(view.labels()).not.toContain("News, Announcement channel");
    expect(view.labels()).not.toContain("UI, Screens");
    const input = view.host.querySelector<HTMLInputElement>('input[aria-label="Filter conversations"]')!;
    await act(async () => {
      input.value = "ui";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(view.labels()).toEqual([
      "Project Alpha, 1 conversation",
      "Design, 1 conversation",
      "UI, Screens",
    ]);
  } finally {
    await view.done();
  }
});

it("creates an announcement channel in a space from its header (QA-019-01)", async () => {
  const view = await renderNav();
  try {
    const create = [...view.host.querySelectorAll("button")].filter((b) => b.textContent === "New channel");
    // One for the space and one for its category.
    expect(create).toHaveLength(2);
    await act(async () => create[0].click());
    await act(async () => view.button("Announcement channel")!.click());
    const name = view.host.querySelector<HTMLInputElement>('input[aria-label="Conversation name"]')!;
    await act(async () => {
      name.value = "Releases";
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const topic = view.host.querySelector<HTMLInputElement>('input[aria-label="Channel topic"]')!;
    await act(async () => {
      topic.value = "Release notes";
      topic.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => view.button("Design")!.click());
    await act(async () => view.button("Create announcement channel")!.click());
    expect(view.calls.find((c) => c.method === "POST")).toEqual({
      path: "/companies/c/conversations",
      method: "POST",
      body: {
        kind: "channel",
        title: "Releases",
        public: true,
        participantIds: [],
        postingPolicy: "announcement",
        spaceId: "s1",
        categoryId: "k1",
        topic: "Release notes",
      },
    });
  } finally {
    await view.done();
  }
});

it("keeps every room listed when the navigation snapshot cannot load (older servers)", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const previous = ws.request;
  ws.conversations = [
    { id: "general", kind: "channel", title: "general", public: true, spaceId: "gone" },
    { id: "group", kind: "group", title: "Delivery", public: false },
  ];
  ws.request = async (path: string) => {
    if (path.includes("/connect/v2/")) throw Error("Not found");
    return { conversations: [] };
  };
  try {
    await act(async () => root.render(<ConnectList />));
    expect(navLabels(host)).toEqual([
      "Channels, 1 conversation",
      "general, Standard channel",
      "Groups, 1 conversation",
      "Delivery, Private group",
    ]);
  } finally {
    ws.request = previous;
    ws.conversations = [];
    clearNavCache();
    await act(async () => root.unmount());
  }
});

// T019 review item 5 (mobile parity): space administration, channel moves,
// favorites past the first page and freshness on unknown references. The
// request shapes come from shared/communication/spaces.ts; the server decides.
const adminNav = {
  spaces: [
    { id: "s1", name: "Project Alpha", kind: "project", position: 0, version: 3, canManage: true, canCreateChannel: true, role: "manager" },
    { id: "s2", name: "Team Beta", kind: "team", position: 1, version: 1, canManage: true, canCreateChannel: true, role: "manager" },
  ],
  categories: [
    { id: "k1", spaceId: "s1", name: "Design", position: 0, version: 2 },
    { id: "k2", spaceId: "s1", name: "Build", position: 1, version: 1 },
  ],
  favorites: ["far"],
  favoriteRooms: [{ id: "far", kind: "channel", title: "far-away", public: true }],
  collapsed: [],
  canCreateSpace: true,
};
async function renderAdmin(
  conversations: any[] = [{ id: "ui", kind: "channel", title: "UI", public: false, spaceId: "s1", categoryId: "k1" }],
  navFor: (served: number) => unknown = () => adminNav,
) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const previous = ws.request;
  ws.conversations = conversations;
  const calls: { path: string; method?: string; body?: unknown }[] = [];
  let served = 0;
  ws.request = vi.fn(async (path: string, method?: string, body?: unknown) => {
    calls.push({ path, method, body });
    if (path.endsWith("/connect/v2/nav")) return navFor(++served);
    if (path.endsWith("/members") && !method) return { members: [{ userId: "v", role: "member" }] };
    if (path.endsWith("/connect/v2/spaces") && method === "POST") return { space: { id: "s9" } };
    return { conversations: [] };
  });
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === text);
  const click = async (text: string) => {
    const b = button(text);
    expect(b, text).toBeTruthy();
    await act(async () => b!.click());
  };
  const type = async (label: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    expect(input, label).toBeTruthy();
    await act(async () => {
      input!.value = value;
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const writes = () => calls.filter((c) => c.method && c.method !== "GET" && !c.path.includes("/nav/sections"));
  return {
    host,
    root,
    calls,
    writes,
    button,
    click,
    type,
    async done() {
      ws.request = previous;
      ws.conversations = [];
      clearNavCache();
      await act(async () => root.unmount());
    },
  };
}

it("creates a team space with members from the list (review item 5)", async () => {
  const view = await renderAdmin();
  try {
    await act(async () => view.root.render(<ConnectList />));
    await view.click("New space");
    await view.type("Space name", "  Launch crew ");
    await view.type("Space icon", "🚀");
    await view.click("Sam");
    await view.click("Create space");
    expect(view.writes()).toEqual([
      {
        path: "/companies/c/connect/v2/spaces",
        method: "POST",
        body: { name: "Launch crew", kind: "team", icon: "🚀", memberIds: ["v"] },
      },
    ]);
    // The snapshot is read again after the space exists.
    expect(view.calls.filter((c) => c.path.endsWith("/connect/v2/nav")).length).toBeGreaterThanOrEqual(2);
  } finally {
    await view.done();
  }
});

it("manages a space: rename, categories, managers and archive (review item 5)", async () => {
  const view = await renderAdmin();
  try {
    await act(async () => view.root.render(<ConnectList />));
    const manage = [...view.host.querySelectorAll("button")].filter((b) => b.textContent === "Manage");
    expect(manage).toHaveLength(2);
    await act(async () => manage[0].click());
    expect(view.calls.some((c) => c.path === "/companies/c/connect/v2/spaces/s1/members" && !c.method)).toBe(true);
    await view.type("Space name", "Alpha 2");
    await view.click("Save space");
    await view.click("Make manager");
    await view.type("New category", "Ops");
    await view.click("Add category");
    // Design (position 0) moves below Build (position 1).
    await act(async () => [...view.host.querySelectorAll("button")].filter((b) => b.textContent === "Down")[0].click());
    await act(async () => [...view.host.querySelectorAll("button")].filter((b) => b.textContent === "Delete")[1].click());
    await view.click("Archive space");
    expect(view.writes()).toEqual([
      { path: "/companies/c/connect/v2/spaces/s1", method: "PATCH", body: { expectedVersion: 3, name: "Alpha 2", icon: "" } },
      { path: "/companies/c/connect/v2/spaces/s1/members", method: "POST", body: { userId: "v", role: "manager", active: true } },
      { path: "/companies/c/connect/v2/spaces/s1/categories", method: "POST", body: { name: "Ops" } },
      { path: "/companies/c/connect/v2/spaces/s1/categories/k1", method: "PATCH", body: { expectedVersion: 2, position: 1 } },
      { path: "/companies/c/connect/v2/spaces/s1/categories/k2", method: "PATCH", body: { expectedVersion: 1, position: 0 } },
      { path: "/companies/c/connect/v2/spaces/s1/categories/k2?expectedVersion=1", method: "DELETE", body: undefined },
      { path: "/companies/c/connect/v2/spaces/s1", method: "PATCH", body: { expectedVersion: 3, archived: true } },
    ]);
  } finally {
    await view.done();
  }
});

it("offers no space administration when the server does not allow it (review item 5)", async () => {
  const view = await renderAdmin(undefined, () => ({
    ...adminNav,
    canCreateSpace: false,
    spaces: adminNav.spaces.map((s) => ({ ...s, canManage: false, role: "" })),
  }));
  try {
    await act(async () => view.root.render(<ConnectList />));
    expect(view.button("New space")).toBeUndefined();
    expect(view.button("Manage")).toBeUndefined();
  } finally {
    await view.done();
  }
});

it("lists favorites past the loaded pages and reloads once for an unknown space (review items 7, minor)", async () => {
  const view = await renderAdmin(
    [{ id: "ops", kind: "channel", title: "ops", public: true, spaceId: "s3" }],
    (served) =>
      served === 1
        ? adminNav
        : { ...adminNav, spaces: [...adminNav.spaces, { id: "s3", name: "Gamma", kind: "team", position: 2 }] },
  );
  try {
    await act(async () => view.root.render(<ConnectList />));
    await act(async () => {});
    const labels = navLabels(view.host);
    expect(labels.slice(0, 2)).toEqual(["Favorites, 1 conversation", "far-away, Standard channel"]);
    expect(labels).toContain("Gamma, 1 conversation");
    expect(view.calls.filter((c) => c.path.endsWith("/connect/v2/nav"))).toHaveLength(2);
  } finally {
    await view.done();
  }
});

it("moves a channel between spaces and categories from its details (review item 5)", async () => {
  const view = await renderAdmin();
  const changed = vi.fn(async () => {});
  const conversation = {
    id: "ui",
    kind: "channel",
    title: "UI",
    public: false,
    archived: false,
    version: 7,
    forwarding: "deny",
    spaceId: "s1",
    categoryId: "k1",
    permissions: { post: true, manage: true, editDetails: true, setPostingPolicy: true },
  };
  try {
    await act(async () => view.root.render(<ChannelDetails conversation={conversation} onChanged={changed} />));
    await view.click("Move to category Build");
    await view.click("Uncategorized");
    await view.click("Move to Team Beta");
    await view.click("No space (company channels)");
    const moves = view.writes().filter((c) => c.path === "/companies/c/conversations/ui");
    expect(moves.map((c) => c.body)).toEqual([
      { expectedVersion: 7, categoryId: "k2" },
      { expectedVersion: 7, categoryId: "" },
      { expectedVersion: 7, spaceId: "s2" },
      { expectedVersion: 7, spaceId: "" },
    ]);
    expect(changed).toHaveBeenCalledTimes(4);
  } finally {
    await view.done();
  }
});

it("offers no channel move without space management (review item 5)", async () => {
  const view = await renderAdmin(undefined, () => ({
    ...adminNav,
    spaces: adminNav.spaces.map((s) => ({ ...s, canManage: false, role: "" })),
  }));
  const conversation = {
    id: "ui",
    kind: "channel",
    title: "UI",
    public: false,
    archived: false,
    version: 7,
    forwarding: "deny",
    spaceId: "s1",
    permissions: { post: true, manage: true, editDetails: true, setPostingPolicy: true },
  };
  try {
    await act(async () => view.root.render(<ChannelDetails conversation={conversation} onChanged={async () => {}} />));
    expect(view.button("Move to Team Beta")).toBeUndefined();
    expect(view.button("Uncategorized")).toBeUndefined();
  } finally {
    await view.done();
  }
});
