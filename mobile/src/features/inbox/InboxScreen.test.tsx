// @vitest-environment happy-dom
// C-INBOX-01: both parts, one spoken sentence for each row, all states, and one number for the switch and the tab.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import type { AppMessage } from "../shell/messages";
import { InboxScreen } from "./InboxScreen";
import { inboxStore } from "./useInbox";
import { useInboxCount } from "./useInboxCount";

const env = vi.hoisted(() => ({
  w: {} as any,
  say: vi.fn(),
  push: vi.fn(),
  request: vi.fn(),
  center: vi.fn(),
  markRead: vi.fn(),
  setDnd: vi.fn(),
  badge: vi.fn(),
  quiet: vi.fn(),
  save: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
  fontScale: 1,
  client: { endpoint: "https://fixture.test", generation: 1, request: (..._all: unknown[]): unknown => undefined },
}));
vi.mock("expo-router", () => ({ router: { push: env.push }, useIsFocused: () => true }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ children }: { children?: ReactNode }) => createElement("main", {}, children),
}));
vi.mock("../shell/savedData", () => ({ savedData: { save: env.save, remove: env.remove } }));
vi.mock("../../notifications", () => ({
  loadNotificationCenter: env.center,
  markNotificationsRead: env.markRead,
  setDnd: env.setDnd,
}));
vi.mock("../../realtime", () => ({ setRealtimeDnd: env.quiet }));
vi.mock("../../appBadge", () => ({ applyAppBadge: env.badge }));
vi.mock("../../meetingLobbyNotice", () => ({ openActiveMeetingLobby: () => false }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: env.fontScale }),
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    RefreshControl: ({ onRefresh, children }: any) =>
      createElement("div", {}, createElement("button", { "aria-label": "Pull to refresh", onClick: onRefresh }), children),
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

// --- The server -----------------------------------------------------------------------------------------

const item = (id: string, kind: string, sourceKind: string, sourceId: string, title: string, more = {}) => ({
  id, kind, sourceKind, sourceId, title, state: "open", canDecide: false, ownerName: "Ananya Nair",
  link: "", summary: "", snoozedUntil: null, dueAt: null, ...more,
});
const expense = item("i1", "expense_review", "expense", "e", "Blue Orbit Travels", { canDecide: true });
const late = item("i2", "deadline", "task", "late", "Reconcile receivables");
const putOff = item("i3", "task_review", "task", "r", "Load test", { canDecide: true, snoozedUntil: "2026-12-25T03:30:00Z" });
const finished = item("i4", "task_review", "task", "old", "Old drawing", { state: "resolved" });
const comment = {
  id: "w1", kind: "comment", title: "New comment", body: "T-1 · Paint the frame", taskId: "t", read: false,
  createdAt: "2026-12-24T11:30:00Z",
};
const approved = {
  id: "w2", kind: "review", title: "Task approved", body: "T-2 · Plan the store", taskId: "t2", read: true,
  createdAt: "2026-12-23T11:00:00Z",
};
const reply = {
  eventId: "c1", conversationId: "dm", kind: "", reason: "thread_reply", messageId: "m", read: false,
  createdAt: "2026-12-24T11:00:00Z",
};
const invitation = {
  id: "inv", email: "", role: "member", title: "", invitedByName: "Dev Kulkarni", status: "pending",
  expiresAt: "2027-01-01T12:00:00Z", companyId: "m", companyName: "Meridian",
};

type Answer = () => unknown;
/** What the test server answers now. A test changes one of them. */
let server: Record<"items" | "all" | "unread" | "history" | "older" | "read" | "invitations" | "answer", Answer>;
const fails = (status: number) => () => Promise.reject(new NativeApiError(status, "code", "The server said no."));
const EXPENSE_ROW = "Blue Orbit Travels, ₹12,500.00, Ananya Nair, Decide";
const LATE_ROW = "Reconcile receivables, 3 days late, Open";
const COMMENT_ROW = "New comment, T-1 · Paint the frame, 5:00 pm, Open";
const REPLY_ROW = "Aditi replied to you, 4:30 pm, Open";

const workspace = (more = {}) => ({
  company: "c",
  session: { user: { id: "me" } },
  policyEpoch: 1,
  foreground: true,
  appActive: true,
  attentionEpoch: 0,
  recordEpoch: 0,
  saved: null,
  error: "",
  conversations: [{ id: "dm", kind: "dm", title: "Direct message", peerId: "aditi" }],
  refresh: vi.fn(async () => {}),
  retryCompanyAccess: vi.fn(async () => {}),
  reloadSession: vi.fn(async () => {}),
  select: vi.fn(),
  work: {
    company: { id: "c", timezone: "Asia/Kolkata" },
    me: { id: "me", name: "Rohan Mehta", role: "founder" },
    people: [{ id: "me", name: "Rohan Mehta" }, { id: "aditi", name: "Aditi Rao" }],
    tasks: [{ id: "late", title: "Reconcile receivables", status: "in_progress", ownerId: "me", reviewerId: "", dueDate: "2026-12-21" }],
    expenses: [{ id: "e", amountMinor: 1250000, currency: "INR", status: "submitted", createdBy: "x" }],
    notificationUnread: 1,
    notificationTotal: 2,
  },
  ...more,
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") }); // 5:30 pm in India
  vi.clearAllMocks();
  env.fontScale = 1;
  env.client.generation = 1;
  env.client.request = env.request;
  env.w = workspace();
  server = {
    items: () => ({ items: [expense, late, putOff] }),
    all: () => ({ items: [expense, late, putOff, finished] }),
    unread: () => ({ items: [comment], snapshot: "s", nextCursor: "" }),
    history: () => ({ items: [comment, approved], snapshot: "s", nextCursor: "" }),
    older: () => ({ items: [], snapshot: "s", nextCursor: "" }),
    read: () => ({}),
    invitations: () => ({ invitations: [] }),
    answer: () => ({}),
  };
  env.request.mockImplementation(async (path: string, method = "GET") => {
    if (path === "/invitations") return server.invitations();
    if (path.startsWith("/invitations/")) return server.answer();
    if (method === "POST" && path === "/companies/c/notifications/read") return server.read();
    if (path === "/companies/c/attention/i1")
      return { item: { ...expense, version: 7, actions: ["resolve", "snooze", "unsnooze"], canRoute: false, routePeople: [] } };
    if (method === "POST" && path === "/companies/c/attention/i1/transition") return {};
    if (path.includes("/attention?")) return path.includes("state=open") ? server.items() : server.all();
    if (path.includes("cursor=")) return server.older();
    if (path.includes("/notifications?")) return path.includes("filter=unread") ? server.unread() : server.history();
    throw new Error(`Nobody answers ${method} ${path}`);
  });
  env.center.mockImplementation(async () => ({
    items: [reply],
    summary: { badge: 1, mentions: 0, total: 1 },
    dnd: { enabled: false, active: false },
  }));
  env.markRead.mockResolvedValue(undefined);
  env.setDnd.mockResolvedValue({ enabled: true, active: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  inboxStore.open(null, "");
  host.remove();
  vi.useRealTimers();
});

/** The number that a tab bar would show. */
function Tab() {
  return createElement("output", {}, String(useInboxCount()));
}
const wait = (ms = 20) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function show() {
  await act(async () => root.render(createElement("div", {}, <InboxScreen />, <Tab />)));
  await wait();
}
const labels = () => [...host.querySelectorAll<HTMLElement>("[aria-label]")];
const find = (label: string) => labels().filter((one) => one.getAttribute("aria-label") === label).at(-1);
async function press(label: string) {
  await act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    // Two taps close together are one double tap
    await vi.advanceTimersByTimeAsync(500);
  });
}
const rows = () => [...host.querySelectorAll('[data-testid="inbox-row"]')].map((row) => row.getAttribute("aria-label"));
const headers = () => [...host.querySelectorAll('[role="heading"], h1, h2')].map((one) => one.textContent);
const tab = () => host.querySelector("output")?.textContent;
const switchWords = () =>
  [...host.querySelectorAll('[role="radio"]')].map((one) => one.getAttribute("aria-label"));
const said = () => env.say.mock.calls.at(-1)?.[0] as AppMessage;
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([path, , body]) => [path, body]);

describe("the list", () => {
  it("has both parts and speaks each row as one sentence", async () => {
    await show();
    expect(headers()).toEqual(["Needs your answer", "Updates"]);
    expect(rows()).toEqual([EXPENSE_ROW, LATE_ROW, COMMENT_ROW, REPLY_ROW]);
  });

  it("has Later, Done and read updates only in All", async () => {
    await show();
    await press("All");
    expect(headers()).toEqual(["Needs your answer", "Updates", "Later", "Done"]);
    expect(rows()).toEqual([
      EXPENSE_ROW,
      LATE_ROW,
      "New comment, T-1 · Paint the frame, 5:00 pm, New, Open",
      "Aditi replied to you, 4:30 pm, New, Open",
      "Task approved, T-2 · Plan the store, Wed 23 Dec, 4:30 pm, Open",
      "Load test, Until tomorrow, 9:00 am, Task to review, Ananya Nair, Open",
      "Old drawing, Done, Task to review, Ananya Nair, Open",
    ]);
  });

  it("shows an arrow in place of the word with large text", async () => {
    await show();
    const row = () => find(EXPENSE_ROW)!;
    expect(row().textContent).toContain("Decide");
    env.fontScale = 2;
    await show();
    expect(row().textContent).not.toContain("Decide");
    expect(row().querySelector('[data-icon="open"]')).not.toBeNull();
  });

  it("opens the page of a row and marks an update as read", async () => {
    await show();
    await press(EXPENSE_ROW);
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/expense/[id]", params: { company: "c", id: "e" } });
    expect(posts()).toEqual([]);

    await press(COMMENT_ROW);
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { company: "c", id: "t" } });
    expect(posts()).toEqual([["/companies/c/notifications/read", { ids: ["w1"] }]]);

    await press(REPLY_ROW);
    expect(env.w.select).toHaveBeenCalledWith("dm");
    expect(env.markRead).toHaveBeenLastCalledWith("c", ["c1"]);
    expect(rows()).toEqual([EXPENSE_ROW, LATE_ROW]);
  });

  it("opens an update that is read already without telling the server again", async () => {
    await show();
    await press("All");
    await press("Task approved, T-2 · Plan the store, Wed 23 Dec, 4:30 pm, Open");
    expect(env.push).toHaveBeenLastCalledWith({ pathname: "/task/[id]", params: { company: "c", id: "t2" } });
    expect(posts()).toEqual([]);
    expect(env.markRead).not.toHaveBeenCalled();
  });

  it("drops an item with the next beat after the server took it away", async () => {
    await show();
    expect(rows()).toContain(EXPENSE_ROW);
    server.items = () => ({ items: [late, putOff] });
    env.w = { ...env.w, attentionEpoch: 1 };
    await show();
    expect(rows()).toEqual([LATE_ROW, COMMENT_ROW, REPLY_ROW]);
    expect(tab()).toBe("3");
  });

  it("keeps an update unread when the mark did not arrive", async () => {
    server.read = fails(500);
    await show();
    await press(COMMENT_ROW);
    expect(rows()).toContain(COMMENT_ROW);
  });

  it("has more actions for work items only, also for what is set to later", async () => {
    await show();
    await press("All");
    const more = labels().map((one) => one.getAttribute("aria-label")).filter((label) => label?.startsWith("More for"));
    expect(more).toEqual(["More for Blue Orbit Travels", "More for Reconcile receivables", "More for Load test"]);
  });

  it("removes an item, and does not bring its hidden update up as something new", async () => {
    const double = { ...comment, id: "w3", kind: "finance", title: "Expense awaiting approval", taskId: "", expenseId: "e" };
    server.unread = () => ({ items: [comment, double], snapshot: "s", nextCursor: "" });
    env.w.work.notificationUnread = 2;
    await show();
    expect(tab()).toBe("4");
    await press("More for Blue Orbit Travels");
    await press("Remove from my Inbox, The work itself does not change");
    const field = host.querySelector<HTMLTextAreaElement>('textarea[aria-label^="Why?"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Paid in cash");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    server.items = () => ({ items: [late, putOff] });
    await press("Remove");
    await wait();
    expect(posts()).toEqual([
      ["/companies/c/attention/i1/transition", { expectedVersion: 7, retryKey: "key", action: "resolve", reason: "Paid in cash" }],
      ["/companies/c/notifications/read", { ids: ["w3"] }],
    ]);
    expect(said()).toEqual({ kind: "done", title: "Removed from your Inbox" });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(rows()).toEqual([LATE_ROW, COMMENT_ROW, REPLY_ROW]);
    expect(tab()).toBe("3");
  });
});

describe("the number", () => {
  it("is the same on the switch and on the tab, without what is set to later", async () => {
    await show();
    expect(switchWords()).toEqual(["Unread 4", "All"]);
    expect(tab()).toBe("4");
  });

  it("gives the number of all companies to the app icon, and the pause of this company to its sounds", async () => {
    env.center.mockResolvedValue({
      items: [reply],
      summary: { badge: 1, mentions: 0, total: 7 },
      dnd: { enabled: true, active: true },
    });
    await show();
    expect(env.badge).toHaveBeenLastCalledWith(7);
    expect(env.quiet).toHaveBeenLastCalledWith("c", true);
  });

  it("counts updates that are not loaded yet, and older ones come with the scrolling", async () => {
    let answer: (page: unknown) => void = () => {};
    let refuse: (error: Error) => void = () => {};
    server.unread = () => ({ items: [comment], snapshot: "s", nextCursor: "next" });
    server.older = () => new Promise((resolve, reject) => ([answer, refuse] = [resolve, reject]));
    env.w.work.notificationUnread = 120;
    await show();
    expect(switchWords()[0]).toBe("Unread 99+");
    expect(tab()).toBe("123");

    // The end of the list asks. In this test nothing has a height, so the test asks too
    act(() => void inboxStore.older("unread"));
    await wait();
    await act(async () => refuse(new Error("No answer")));
    await wait();
    expect(host.textContent).toContain("Older updates could not be loaded.");
    expect(rows()).toContain(COMMENT_ROW);

    await press("Load older updates again");
    await act(async () =>
      answer({ items: [{ ...comment, id: "w9", title: "Update requested", kind: "nudge" }], snapshot: "s", nextCursor: "" }),
    );
    await wait();
    expect(env.request.mock.calls.some(([path]) => path.includes("snapshot=s&cursor=next"))).toBe(true);
    expect(rows()).toContain("Update requested, T-1 · Paint the frame, 5:00 pm, Open");
    expect(tab()).toBe("5");
  });
});

describe("states", () => {
  it("says that it loads, and shows nothing half", async () => {
    server.items = () => new Promise(() => {});
    await show();
    expect(find("Loading your Inbox")).toBeDefined();
    expect(rows()).toEqual([]);
  });

  it("says that nothing waits", async () => {
    server.items = () => ({ items: null });
    server.unread = () => ({ items: [], snapshot: "s", nextCursor: "" });
    env.w.work.notificationUnread = 0;
    env.center.mockResolvedValue({ items: [], summary: { badge: 0, mentions: 0, total: 0 }, dnd: { enabled: false, active: false } });
    await show();
    expect(host.textContent).toContain("Nothing waits for you");
    expect(switchWords()[0]).toBe("Unread");
    expect(tab()).toBe("0");
  });

  it("keeps the other parts when one fails, and tries only that one again", async () => {
    env.center.mockRejectedValue(new NativeApiError(500, "internal", "Broken"));
    await show();
    expect(rows()).toEqual([EXPENSE_ROW, LATE_ROW, COMMENT_ROW]);
    const again = "Try again. Updates from chats and calls could not be loaded.";
    await press(again);
    expect(said()).toMatchObject({ kind: "failed", title: "Updates from chats and calls could not be loaded" });

    env.center.mockResolvedValue({ items: [reply], summary: { badge: 1, mentions: 0, total: 1 }, dnd: { enabled: false, active: false } });
    await press(again);
    expect(rows()).toContain(REPLY_ROW);
    expect(find(again)).toBeUndefined();
  });

  it("offers Try again when nothing could be loaded", async () => {
    const { items, unread } = server;
    server.items = server.unread = fails(500);
    env.center.mockRejectedValueOnce(new Error("Broken"));
    await show();
    expect(host.textContent).toContain("We could not load your Inbox");
    Object.assign(server, { items, unread });
    await press("Try again");
    expect(rows()).toEqual([EXPENSE_ROW, LATE_ROW, COMMENT_ROW, REPLY_ROW]);
  });

  it("shows and keeps nothing when the server refuses", async () => {
    await show();
    expect(rows()).toHaveLength(4);
    const { items } = server;
    server.items = fails(403);
    env.w = { ...env.w, attentionEpoch: 1 };
    await show();
    expect(rows()).toEqual([]);
    expect(host.textContent).toContain("You cannot open the Inbox");
    expect(host.textContent).not.toContain("Aditi");
    expect(env.remove).toHaveBeenCalledWith("inbox");
    expect(tab()).toBe("0");

    server.items = items;
    await press("Try again");
    expect(rows()).toEqual([EXPENSE_ROW, LATE_ROW, COMMENT_ROW, REPLY_ROW]);
  });

  it("never shows the answer for another company", async () => {
    let answer: (page: unknown) => void = () => {};
    server.items = () => new Promise((resolve) => (answer = resolve));
    await show();
    env.w = workspace({ company: "d", work: null });
    await show();
    await act(async () => answer({ items: [expense] }));
    await wait();
    expect(rows()).toEqual([]);
    expect(host.textContent).not.toContain("Blue Orbit");
    expect(env.save).not.toHaveBeenCalled();
  });
});

describe("another company", () => {
  it("never gets the older updates of the company before", async () => {
    let answer: (page: unknown) => void = () => {};
    server.unread = () => ({ items: [comment], snapshot: "s", nextCursor: "next" });
    server.older = () => new Promise((resolve) => (answer = resolve));
    await show();
    act(() => void inboxStore.older("unread"));
    await wait();
    expect(env.request.mock.calls.some(([path]) => path.includes("cursor=next"))).toBe(true);

    server.unread = () => ({ items: [], snapshot: "s2", nextCursor: "" });
    env.w = workspace({ company: "d", work: { ...env.w.work, company: { id: "d", timezone: "Asia/Kolkata" }, notificationUnread: 0 } });
    await show();
    await act(async () => answer({ items: [{ ...comment, id: "w9", title: "Update requested" }], snapshot: "s", nextCursor: "" }));
    await wait();
    expect(rows()).toEqual([EXPENSE_ROW, LATE_ROW, REPLY_ROW]);
    expect(host.textContent).not.toContain("Update requested");
  });
});

describe("without internet", () => {
  const saved = (inbox: object) => ({
    home: { data: { company: { id: "c", timezone: "Asia/Kolkata" }, me: { id: "me", name: "Rohan Mehta" }, people: [] }, savedAt: 1, cut: false },
    inbox: { data: inbox, savedAt: 1, cut: false },
  });
  const offline = (inbox: object) => workspace({ foreground: false, work: null, saved: saved(inbox) });

  it("shows the saved copy without a number, and says what is not in it", async () => {
    env.w = offline({ rows: [late], updates: [{ ...comment, kind: undefined }] });
    await show();
    expect(rows()).toEqual(["Reconcile receivables, Due soon or late, Open", COMMENT_ROW]);
    expect(switchWords()[0]).toBe("Unread");
    expect(host.textContent).toContain("They need internet.");
    expect(find("More for Reconcile receivables")).toBeUndefined();
    expect(env.request).not.toHaveBeenCalled();
  });

  it("does not say that nothing waits when nothing is saved", async () => {
    env.w = offline({ rows: [] });
    await show();
    expect(host.textContent).toContain("Not everything is saved here");
    expect(host.textContent).not.toContain("Nothing waits for you");
  });

  it("changes nothing", async () => {
    env.w = offline({ rows: [late] });
    await show();
    await press("Mark all read");
    expect(said()).toMatchObject({ kind: "failed", title: "This needs internet", detail: "Nothing was changed." });
    await press("Pause alerts");
    expect(said()).toMatchObject({ title: "This needs internet" });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(posts()).toEqual([]);
  });

  it("saves the items and the updates while there is internet", async () => {
    await show();
    expect(env.save).toHaveBeenLastCalledWith("inbox", {
      rows: [expense, late, putOff],
      updates: [comment],
    });
  });
});

describe("Mark all read", () => {
  it("marks work and chat, and says what is left", async () => {
    await show();
    await press("Mark all read");
    expect(posts()).toEqual([["/companies/c/notifications/read", { ids: [], through: "s" }]]);
    expect(env.markRead).toHaveBeenCalledWith("c", undefined);
    expect(said()).toEqual({
      kind: "done",
      title: "Updates are read",
      detail: "1 thing still needs your answer. 1 update stays until the work is done.",
    });
    expect(rows()).toEqual([EXPENSE_ROW, LATE_ROW]);
    expect(tab()).toBe("2");
  });

  it("works with a server that sends the updates with the work and has no pages", async () => {
    const { notificationUnread: _unread, notificationTotal: _total, ...work } = env.w.work;
    env.w = { ...env.w, work: { ...work, notifications: [approved, comment] } };
    await show();
    expect(rows()).toEqual([EXPENSE_ROW, LATE_ROW, COMMENT_ROW, REPLY_ROW]);
    expect(tab()).toBe("4");
    await press("Mark all read");
    expect(posts()).toEqual([["/companies/c/notifications/read", { ids: [] }]]);
    expect(said()).toMatchObject({ kind: "done", title: "Updates are read" });
    expect(env.request.mock.calls.some(([path]) => path.includes("/notifications?"))).toBe(false);
  });

  it("leaves a meeting invitation, which needs an answer", async () => {
    const asks = { ...reply, eventId: "c2", reason: "meeting_invitation", meetingId: "meet", occurrenceId: "occ" };
    env.center.mockResolvedValue({ items: [reply, asks], summary: { badge: 2, mentions: 0, total: 2 }, dnd: { enabled: false, active: false } });
    await show();
    await press("Mark all read");
    expect(env.markRead).toHaveBeenCalledWith("c", ["c1"]);
    expect(rows()).toContain("Meeting invitation, Aditi Rao, 4:30 pm, Answer");
  });

  it("says when it did not work, and when only a part did", async () => {
    server.read = fails(500);
    env.markRead.mockRejectedValueOnce(new Error("Broken"));
    await show();
    await press("Mark all read");
    expect(said()).toMatchObject({ kind: "failed", title: "Updates not marked as read", action: { label: "Try again" } });
    expect(rows()).toHaveLength(4);

    await press("Mark all read");
    expect(said()).toMatchObject({ kind: "failed", title: "Some updates are still unread" });
    expect(rows()).toEqual([EXPENSE_ROW, LATE_ROW, COMMENT_ROW]);
  });
});

describe("sheets", () => {
  it("pauses alerts for one hour and turns them on again", async () => {
    await show();
    await press("Pause alerts");
    env.center.mockResolvedValue({
      items: [reply],
      summary: { badge: 1, mentions: 0, total: 1 },
      dnd: { enabled: true, active: true, until: "2026-12-24T13:00:00Z" },
    });
    await press("1 hour");
    expect(env.setDnd).toHaveBeenLastCalledWith("c", true, expect.stringMatching(/^2026-12-24T13:00:\d\dZ$/));
    expect(said()).toMatchObject({ kind: "done", title: "Alerts are paused" });

    await press("Alerts paused until 6:30 pm");
    await press("Turn on, You get alerts again at once");
    expect(env.setDnd).toHaveBeenLastCalledWith("c", false, undefined);
  });

  it("keeps the sheet open with a text when pausing did not work", async () => {
    await show();
    await press("Pause alerts");
    env.setDnd.mockRejectedValueOnce(new NativeApiError(0, "network", "No answer"));
    await press("8 hours");
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("This needs internet. Nothing was changed.");
    expect(env.say).not.toHaveBeenCalled();
  });

  it("answers an invitation to a company, which is the first row", async () => {
    server.invitations = () => ({ invitations: [invitation] });
    await show();
    expect(rows()[0]).toBe("Join Meridian, Member, Answer");
    expect(tab()).toBe("5");
    await press("Join Meridian, Member, Answer");
    const dialog = host.querySelector('[role="dialog"]')!;
    for (const words of ["Join Meridian?", "Your role: Member", "Invited by Dev Kulkarni", "Open until Fri 1 Jan 2027, 5:30 pm"])
      expect(dialog.textContent).toContain(words);

    server.answer = () => {
      server.invitations = () => ({ invitations: [] });
      return {};
    };
    await press("Decline");
    expect(posts()).toEqual([["/invitations/inv/decline", {}]]);
    expect(said()).toMatchObject({ kind: "done", title: "Invitation declined" });
    expect(rows()).not.toContain("Join Meridian, Member, Answer");
  });

  it("keeps the invitation open when the answer did not arrive", async () => {
    server.invitations = () => ({ invitations: [invitation] });
    server.answer = fails(409);
    await show();
    await press("Join Meridian, Member, Answer");
    await press("Accept");
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("The server said no.");
    expect(env.say).not.toHaveBeenCalled();
  });
});
