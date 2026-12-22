// @vitest-environment happy-dom
import { act, createElement, Children } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AttentionInbox from "./AttentionInbox";
import { clearAllDrafts } from "./conversationDrafts";
const env = vi.hoisted(() => ({
  company: "c",
  request: vi.fn(),
  epoch: 0,
  foreground: true,
  push: vi.fn(),
  select: vi.fn(),
  notificationUnread: undefined as number | undefined,
  inbox: [] as {
    eventId: string;
    conversationId: string;
    kind: string;
    read: boolean;
    createdAt: string;
  }[],
  notifications: [] as {
    id: string;
    title: string;
    body: string;
    read: boolean;
    createdAt: string;
    taskId?: string;
  }[],
}));
vi.mock("./Invitations", () => ({ MyInvitations: () => null }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "native-attention-key" }));
vi.mock("./client", () => ({
  client: { endpoint: "https://test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));
vi.mock("./Workspace", () => ({
  styles: {},
  useWorkspace: () => ({
    company: env.company,
    session: { user: { id: "u" } },
    foreground: env.foreground,
    attentionEpoch: env.epoch,
    recordEpoch: 0,
    inbox: env.inbox,
    conversations: [
      { id: "chat", kind: "dm", peerId: "peer", title: "Direct message" },
    ],
    work: {
      readBasis: "basis",
      company: { timezone: "Asia/Kolkata" },
      me: { id: "u" },
      people: [{ id: "peer", name: "QA colleague" }],
      notifications: env.notifications,
      notificationUnread: env.notificationUnread,
    },
    refresh: async () => {},
    select: env.select,
  }),
}));
vi.mock("expo-router", () => ({ router: { push: env.push } }));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Action: ({ title, onPress, disabled, accessibilityLabel, selected }: any) =>
    createElement(
      "button",
      {
        onClick: onPress,
        disabled,
        "aria-label": accessibilityLabel,
        "aria-pressed": selected,
      },
      title,
    ),
  Sheet: ({ title, children, onClose }: any) =>
    createElement(
      "section",
      { "aria-label": title },
      createElement("button", { onClick: onClose }, "Close"),
      children,
    ),
}));
vi.mock("./PersonPicker", () => ({
  default: ({ people, onChange, label, value, disabled }: any) =>
    createElement(
      "select",
      {
        "aria-label": label,
        value,
        disabled,
        onChange: (e: any) => onChange(e.target.value),
      },
      createElement("option", { value: "" }, "Choose a person"),
      ...people.map((p: any) =>
        createElement("option", { key: p.id, value: p.id }, p.name),
      ),
    ),
}));
vi.mock("./DeadlinePicker", () => ({ default: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("react-native", () => ({
  // T056 clientInfo reads Platform.OS through the API client.
  Platform: { OS: "web" },
  StyleSheet: { create: (x: unknown) => x },
  ScrollView: ({ children }: any) => createElement("div", {}, children),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityState,
  }: any) =>
    createElement(
      "button",
      {
        onClick: onPress,
        "aria-label": accessibilityLabel,
        "aria-pressed": accessibilityState?.selected,
      },
      children,
    ),
  Text: ({ children, accessibilityRole }: any) =>
    createElement("span", { role: accessibilityRole }, children),
  View: ({ children }: any) => {
    for (const child of Children.toArray(children))
      if (
        (typeof child === "string" && child !== "") ||
        typeof child === "number"
      )
        throw Error("Raw native Inbox text: " + JSON.stringify(child));
    return createElement("div", {}, children);
  },
  TextInput: ({ value, onChangeText, accessibilityLabel, editable }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      disabled: editable === false,
      onInput: (e: any) => onChangeText(e.target.value),
    }),
}));
const item = {
  id: "a",
  companyId: "c",
  recipientId: "u",
  sourceKind: "task",
  sourceId: "t",
  kind: "task_review",
  state: "open",
  version: 1,
  sourceVersion: 4,
  title: "Review native delivery",
  summary: "Check evidence",
  link: "#tasks?task=t",
  ownerName: "Alex",
  canDecide: true,
  canRoute: true,
  actions: ["resolve", "route", "snooze"],
  routePeople: [{ id: "v", name: "Sam", active: true, role: "admin" }],
  snoozedUntil: null,
  dueAt: null,
  reminderState: "pending",
};
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const click = async (label: string) =>
  act(async () => {
    const button = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === label,
    );
    expect(button).toBeTruthy();
    button!.click();
  });
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.company = "c";
  env.foreground = true;
  env.epoch = 0;
  env.notifications = [];
  env.notificationUnread = undefined;
  env.inbox = [];
  env.request.mockReset();
  env.push.mockReset();
  env.select.mockReset();
  env.request.mockImplementation(async (path: string) =>
    path.includes("/attention/a")
      ? { item }
      : { items: [item], hasMore: false, cursor: "" },
  );
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearAllDrafts();
});
it("uses the authorized Inbox count and sends the history snapshot when marking all read", async () => {
  env.notificationUnread = 501;
  env.request.mockImplementation(async (path: string) => path.includes("/attention?") ? { items: [] } : ({
    items: [{
      id: "update",
      title: path.includes("cursor=older") ? "Older pinned update" : "First page update",
      body: "Workspace fixture",
      read: false,
      createdAt: "2026-12-15T00:00:00Z",
    }],
    snapshot: "original-snapshot",
    nextCursor: path.includes("cursor=older") ? "" : "older",
  }));
  await act(async () => root.render(createElement(AttentionInbox)));
  await click("Notifications");
  expect(container.textContent).toContain("Unread (501)");
  await click("Older updates");
  expect(container.textContent).toContain("Older pinned update");
  await click("Mark all read");
  expect(env.request).toHaveBeenCalledWith(
    "/companies/c/notifications/read",
    "POST",
    { ids: [], through: "original-snapshot" },
  );
});
it("marks a tapped workspace notification and all remaining updates as read", async () => {
  env.notifications = [
    {
      id: "one",
      title: "Task assigned",
      body: "Review it",
      read: false,
      createdAt: "2026-10-11T00:00:00Z",
      taskId: "t",
    },
    {
      id: "two",
      title: "Deadline reminder",
      body: "Due soon",
      read: false,
      createdAt: "2026-10-10T00:00:00Z",
    },
  ];
  env.request.mockImplementation(
    async (path: string, method?: string, payload?: { ids: string[] }) => {
      if (path.endsWith("/notifications/read") && method === "POST") {
        env.notifications = env.notifications.map((row) =>
          payload?.ids.length && !payload.ids.includes(row.id)
            ? row
            : { ...row, read: true },
        );
        return { ok: true };
      }
      return { items: [item], hasMore: false, cursor: "" };
    },
  );
  await act(async () => root.render(createElement(AttentionInbox)));
  await click("Notifications");
  expect(
    container.querySelector('button[aria-pressed="true"]')?.textContent,
  ).toBe("Notifications");
  expect(env.request.mock.calls.every(([path]) => path.includes("/attention?"))).toBe(true);
  await click("Unread (2)");
  await act(async () =>
    (
      container.querySelector(
        'button[aria-label^="Task assigned. Review it."][aria-label$="Unread"]',
      ) as HTMLElement
    ).click(),
  );
  expect(env.request).toHaveBeenCalledWith(
    "/companies/c/notifications/read",
    "POST",
    { ids: ["one"] },
  );
  expect(env.push).toHaveBeenCalledWith({
    pathname: "/task/[id]",
    params: { id: "t", company: "c" },
  });
  expect(container.querySelector('[aria-label^="Task assigned"]')).toBeNull();
  await click("Mark all read");
  expect(env.request).toHaveBeenCalledWith(
    "/companies/c/notifications/read",
    "POST",
    { ids: [] },
  );
  expect(container.textContent).toContain("You're caught up");
  expect(container.textContent).not.toContain("Mark all read");
  expect(
    env.request.mock.calls.some(([path]) => path.endsWith("/transition")),
  ).toBe(false);
  await click("All");
  expect(
    container
      .querySelector('button[aria-label^="Task assigned"]')
      ?.getAttribute("aria-label"),
  ).not.toContain("Unread");
  expect(container.textContent).toContain("Deadline reminder");
  expect(
    container.querySelector('button[aria-label^="Deadline reminder"]'),
  ).toBeNull();
});

it("opens chat updates by conversation name and only acknowledges unread events", async () => {
  env.inbox = [
    {
      eventId: "fresh",
      conversationId: "chat",
      kind: "message_created",
      read: false,
      createdAt: "2026-12-14T01:00:00Z",
    },
    {
      eventId: "earlier",
      conversationId: "chat",
      kind: "message_edited",
      read: true,
      createdAt: "2026-12-13T01:00:00Z",
    },
  ];
  await act(async () => root.render(<AttentionInbox />));
  await click("Chat updates");
  expect(container.textContent).not.toContain("Mark all read");
  const unread = container.querySelector<HTMLButtonElement>(
    'button[aria-label^="QA colleague. New message"][aria-label$="Unread"]',
  );
  const read = container.querySelector<HTMLButtonElement>(
    'button[aria-label^="QA colleague. Message edited"]',
  );
  expect(unread).toBeTruthy();
  expect(read).toBeTruthy();
  await act(async () => {
    unread!.click();
    unread!.click();
  });
  expect(env.request.mock.calls).toEqual([
    ["/companies/c/attention?state=open&decisionsOnly=false&limit=100"],
    ["/companies/c/communication/inbox/fresh/ack", "POST", {}],
  ]);
  expect(env.select).toHaveBeenCalledWith("chat");
  expect(env.push).toHaveBeenCalledWith({
    pathname: "/chat/[id]",
    params: { id: "chat", company: "c" },
  });
  await act(async () => read!.click());
  expect(env.request).toHaveBeenCalledTimes(2);
  expect(env.push).toHaveBeenCalledTimes(2);
});

it("keeps task blocker tools scoped to the current task", async () => {
  await act(async () => root.render(<AttentionInbox sourceTaskId="t" />));
  expect(container.textContent).toContain("Task blockers");
  expect(container.textContent).not.toContain("Chat updates");
  const path = env.request.mock.calls[0][0] as string;
  const filters = new URLSearchParams(path.split("?")[1]);
  expect(Object.fromEntries(filters)).toMatchObject({
    state: "open",
    sourceKind: "task",
    sourceId: "t",
    kind: "blocker",
  });
});

it("retains the exact reviewed route through transport failure and duplicate retry presses", async () => {
  let payload: any;
  let calls = 0;
  env.request.mockImplementation(
    async (path: string, method: string, body: any) => {
      if (method === "POST") {
        calls++;
        if (!payload) payload = body;
        if (calls === 1) throw new Error("Network interrupted");
        expect(body).toEqual(payload);
        return { resultVersion: 2 };
      }
      return path.endsWith("/attention/a")
        ? { item }
        : { items: [item], hasMore: false, cursor: "" };
    },
  );
  await act(async () => root.render(<AttentionInbox />));
  await click("Action required");
  expect(container.textContent).toContain("Review native delivery");
  await click("Route");
  const reason = container.querySelector(
    'input[aria-label="Routing reason"]',
  ) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(reason, "Please follow up");
    reason.dispatchEvent(new Event("input", { bubbles: true }));
    reason.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const choice = container.querySelector(
    'select[aria-label="Route to"]',
  ) as HTMLSelectElement;
  await act(async () => {
    choice.value = "v";
    choice.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("Review routing");
  await click("Confirm routing");
  expect(container.textContent).toContain("Network interrupted");
  await click("Retry same action");
  expect(calls).toBe(2);
  expect(payload).toMatchObject({
    action: "route",
    recipientId: "v",
    expectedVersion: 1,
  });
  expect(env.push).not.toHaveBeenCalled();
});
it("rejects a delayed old-company preview and refreshes current source removals", async () => {
  let oldResolve: (v: any) => void = () => {};
  env.request.mockImplementation((path: string) =>
    path.includes("/c/")
      ? new Promise((resolve) => (oldResolve = resolve))
      : Promise.resolve({
          items: [{ ...item, companyId: "d", title: "New native company" }],
          hasMore: false,
          cursor: "",
        }),
  );
  await act(async () => root.render(<AttentionInbox />));
  await click("Action required");
  env.company = "d";
  await act(async () => root.render(<AttentionInbox />));
  await act(async () =>
    oldResolve({
      items: [{ ...item, title: "Old private native preview" }],
      hasMore: false,
      cursor: "",
    }),
  );
  expect(container.textContent).toContain("New native company");
  expect(container.textContent).not.toContain("Old private native preview");
  env.epoch++;
  env.request.mockResolvedValue({ items: [], hasMore: false, cursor: "" });
  await act(async () => root.render(<AttentionInbox />));
  expect(container.textContent).not.toContain("New native company");
});
it("opens company-qualified business navigation independently of Inbox resolution", async () => {
  await act(async () => root.render(<AttentionInbox />));
  await click("Action required");
  await click("Open business decision");
  expect(env.push).toHaveBeenCalledWith({
    pathname: "/task/[id]",
    params: { id: "t", company: "c" },
  });
  expect(env.request.mock.calls.every((c) => c[1] !== "POST")).toBe(true);
});
it("keeps updates read separate and restores authored routing after dismissal", async () => {
  await act(async () => root.render(<AttentionInbox />));
  await click("Chat updates");
  expect(container.textContent).toContain("No chat updates yet");
  expect(container.textContent).not.toContain("Review native delivery");
  await click("Action required");
  await click("Route");
  const reason = container.querySelector(
    'input[aria-label="Routing reason"]',
  ) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(reason, "Recoverable reason");
    reason.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Close");
  await click("Route");
  expect(
    (
      container.querySelector(
        'input[aria-label="Routing reason"]',
      ) as HTMLInputElement
    ).value,
  ).toBe("Recoverable reason");
  expect(env.request.mock.calls.every((c) => c[1] !== "POST")).toBe(true);
});
it("guards duplicate confirmation while a reviewed request is pending", async () => {
  let resolve: (v: any) => void = () => {};
  env.request.mockImplementation(async (path: string, method: string) =>
    method === "POST"
      ? new Promise((r) => (resolve = r))
      : path.endsWith("/attention/a")
        ? { item }
        : { items: [item], hasMore: false, cursor: "" },
  );
  await act(async () => root.render(<AttentionInbox />));
  await click("Action required");
  await click("Resolve");
  const input = container.querySelector("input") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "Handled separately");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Review resolution");
  await act(async () => {
    const b = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Confirm resolution",
    )!;
    b.click();
    b.click();
  });
  expect(env.request.mock.calls.filter((c) => c[1] === "POST")).toHaveLength(1);
  await act(async () => resolve({ resultVersion: 2 }));
});

it("snoozes from the review screen for one hour in company time", async () => {
  const now = Date.parse("2026-12-31T18:12:34Z");
  vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    let sent: any;
    env.request.mockImplementation(async (path: string, method: string, body: any) => {
      if (method === "POST") { sent = body; return {resultVersion:2}; }
      return path.endsWith("/attention/a") ? {item} : {items:[item],hasMore:false,cursor:""};
    });
    await act(async () => root.render(<AttentionInbox />));
    await click("Action required");
    await click("Snooze");
    await click("In one hour");
    await click("Review snooze");
    expect(container.textContent).toContain("GMT");
    await click("Confirm snooze");
    expect(sent).toMatchObject({action:"snooze",snoozedUntil:"2026-12-31T19:12:34.000Z"});
  } finally { vi.restoreAllMocks(); }
});
