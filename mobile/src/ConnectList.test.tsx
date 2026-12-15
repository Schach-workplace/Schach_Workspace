// @vitest-environment happy-dom
import { act, createElement, Children, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import ConnectList from "./ConnectList";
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
vi.mock("./client", () => ({
  client: { request: (path: string) => ws.request(path) },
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
  request: async (_path: string): Promise<unknown> => ({ conversations: [] }),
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
  ];
  let unread = 1;
  ws.request = vi.fn(async () => ({
    conversations: [
      { conversationId: "dm", unread: 0, latestSenderId: "u", latestText: "Sent the checklist" },
      { conversationId: "group", unread, latestSenderId: "v", latestText: "Ready to review" },
    ],
  }));
  try {
    await act(async () => root.render(<ConnectList />));
    expect(host.querySelector('[aria-label="Sam, You: Sent the checklist"]')).toBeTruthy();
    expect(host.querySelector('[aria-label="Delivery, 1 unread message, Ready to review"]')).toBeTruthy();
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
    if (++searchesStarted === 1) {
      return new Promise<never>((_resolve, reject) => {
        rejectSearch = reject;
      });
    }
    return {
      messages: [
        { id: "m", conversationId: "chat", body: "Recovered result" },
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
      ["/companies/c/communication/search?q=result"],
      ["/companies/c/communication/search?q=result"],
    ]);
    expect(host.textContent).toContain("Recovered result");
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
