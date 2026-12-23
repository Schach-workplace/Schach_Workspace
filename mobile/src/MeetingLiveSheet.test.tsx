// @vitest-environment happy-dom
// T040 on mobile: the members' meeting chat sheet: chat with guests labelled,
// hand raise and host lowering, throttled reactions, votes, and a read-only
// view after the meeting.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ request: vi.fn(), appState: { current: "active", listeners: [] as ((s: string) => void)[] } }));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return h.appState.current;
    },
    addEventListener: (_event: string, listener: (s: string) => void) => {
      h.appState.listeners.push(listener);
      return { remove: () => (h.appState.listeners = h.appState.listeners.filter((l) => l !== listener)) };
    },
  },
}));
vi.mock("./client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: h.request } };
});
const form = vi.hoisted(() => ({ typed: vi.fn(), sent: vi.fn() }));
vi.mock("./features/shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    form.typed(typed);
    return form.sent;
  },
}));
vi.mock("./GluestackUI", () => ({
  Text: ({ children, accessibilityLabel }: any) => createElement("span", { "aria-label": accessibilityLabel }, children),
  Box: ({ children, accessibilityLabel }: any) => createElement("div", { "aria-label": accessibilityLabel }, children),
  TextInput: ({ accessibilityLabel, value, multiline, onChangeText }: any) =>
    createElement(multiline ? "textarea" : "input", { "aria-label": accessibilityLabel, value, onChange: (e: any) => onChangeText(e.target.value) }),
}));
vi.mock("./ConnectUI", () => ({
  ui: {},
  Sheet: ({ children, title }: any) => createElement("section", { "aria-label": title }, children),
  Action: ({ title, onPress, disabled, accessibilityLabel }: any) =>
    createElement("button", { onClick: onPress, disabled, "aria-label": accessibilityLabel ?? title }, title),
}));
vi.mock("./MobileUI", () => ({
  StatusNotice: ({ children }: any) => createElement("p", { role: "alert" }, children),
}));
vi.mock("./copy", () => ({ copy: {} }));

import MeetingLiveSheet from "./MeetingLiveSheet";

function view(extra: Record<string, unknown> = {}) {
  return {
    occurrenceId: "o1",
    state: "live",
    live: true,
    admitted: true,
    canHost: true,
    me: { kind: "member", key: "m:u1" },
    chat: [{ id: "c1", seq: 1, authorKind: "guest", authorName: "Sam", guest: true, mine: false, body: "Hello", createdAt: "x" }],
    chatCursor: 1,
    chatMore: false,
    hands: [
      { position: 1, participantKey: "g:g1", kind: "guest", name: "Sam", guest: true, mine: false, raisedAt: "x" },
      { position: 2, participantKey: "m:u2", kind: "member", userId: "u2", name: "Alice", guest: false, mine: false, raisedAt: "x" },
    ],
    polls: [{ id: "p1", question: "Lunch?", options: ["Pizza", "Salad"], state: "open", counts: [0, 1], votes: 1, audience: 4, myChoice: -1, version: 1, createdAt: "x" }],
    reactions: [],
    reactionCursor: 0,
    reactionEmoji: ["👍"],
    retentionDays: 365,
    pollAfterMs: 60000,
    ...extra,
  };
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  h.request.mockReset();
  h.appState.current = "active";
  h.appState.listeners = [];
  vi.useRealTimers();
});

async function flush() {
  for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve());
}
const button = (label: string) => container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
const posts = () => h.request.mock.calls.filter((c) => c[1] === "POST");

function write(label: string, value: string) {
  const input = container.querySelector(`[aria-label="${label}"]`) as HTMLInputElement | HTMLTextAreaElement;
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

it("retains a newer message draft while sending and the same ID on retry", async () => {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  h.request.mockImplementation((path: string, method?: string) => method === "POST" && path.endsWith("/chat") ? new Promise((yes, no) => { resolve = yes; reject = no; }) : Promise.resolve(view()));
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {} })));
  await flush();
  const input = write("Message", "First message");
  act(() => button("Send")!.click());
  await act(async () => reject(new Error("Lost response")));
  expect(input.value).toBe("First message");
  act(() => button("Send")!.click());
  write("Message", "Next draft");
  await act(async () => resolve({ message: { id: "msg", seq: 2, authorKind: "member", authorName: "Me", mine: true, body: "First message", createdAt: "x" } }));
  await flush();
  expect(posts()[0][2]).toEqual(posts()[1][2]);
  expect(input.value).toBe("Next draft");
});

it("empties the chat and the typed text when the server refuses the meeting, and keeps them when it is down", async () => {
  // Two forms: the message and the poll
  const typed = () => form.typed.mock.calls.slice(-2).map(([value]) => value);
  h.request.mockResolvedValue(view());
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {} })));
  await flush();
  expect(typed()).toEqual([false, false]);
  write("Message", "About Sam");
  expect(typed()).toEqual([true, false]);
  const again = async (status: number) => {
    h.request.mockRejectedValue(Object.assign(new Error("Server answer"), { status }));
    act(() => h.appState.listeners.forEach((l) => l("active")));
    await flush();
  };
  await again(503);
  expect(container.textContent).toContain("Sam (guest): Hello");
  expect(typed()).toEqual([true, false]);
  await again(403);
  expect(container.textContent).not.toContain("Sam");
  expect(container.textContent).toContain("This is not available any more.");
  expect(typed()).toEqual([false, false]);
});

it("says that a message was sent", async () => {
  form.sent.mockClear();
  h.request.mockImplementation(async (_path: string, method?: string) =>
    method === "POST" ? { message: { id: "msg", seq: 2, authorKind: "member", authorName: "Me", mine: true, body: "Hi", createdAt: "x" } } : view());
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {} })));
  await flush();
  write("Message", "Hi");
  await act(async () => button("Send")!.click());
  await flush();
  expect(form.sent).toHaveBeenCalledOnce();
});

it("opens Calendar chat at the composer and preserves the draft when visiting Activity", async () => {
  h.request.mockResolvedValue(view());
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {}, initialSection: "chat" })));
  await flush();
  expect(button("Send")).toBeTruthy();
  expect(button("Start poll")).toBeNull();
  write("Message", "Keep this draft");
  await act(async () => button("Activity")!.click());
  expect(button("Start poll")).toBeTruthy();
  expect(button("Send")).toBeNull();
  await act(async () => button("Messages")!.click());
  expect((container.querySelector('[aria-label="Message"]') as HTMLTextAreaElement).value).toBe("Keep this draft");
});

it("reuses the original poll key and preserves edits while the retry is outstanding", async () => {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  h.request.mockImplementation((path: string, method?: string) => method === "POST" && path.endsWith("/polls") ? new Promise((yes, no) => { resolve = yes; reject = no; }) : Promise.resolve(view()));
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {} })));
  await flush();
  const question = write("Question", "Original?");
  const options = write("Options, one per line", "A\nB");
  act(() => button("Start poll")!.click());
  await act(async () => reject(new Error("Lost response")));
  expect(question.value).toBe("Original?");
  act(() => button("Start poll")!.click());
  write("Question", "Next question?");
  write("Options, one per line", "C\nD");
  await act(async () => resolve({ poll: { id: "p2", question: "Original?", options: ["A", "B"], state: "open", counts: [0, 0], votes: 0, audience: 3, myChoice: -1, version: 1, createdAt: "x" } }));
  await flush();
  expect(posts()[0][2]).toEqual(posts()[1][2]);
  expect(question.value).toBe("Next question?");
  expect(options.value).toBe("C\nD");
});

it("loads further ended chat history and retries a failed page", async () => {
  const ended = { state: "ended", live: false, admitted: false, chatMore: true, pollAfterMs: 0 };
  h.request.mockResolvedValue(view(ended));
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {} })));
  await flush();
  h.request.mockRejectedValueOnce(new Error("Page unavailable"));
  await act(async () => button("Load more messages")!.click());
  expect(container.textContent).toContain("Page unavailable");
  h.request.mockResolvedValue(view({ ...ended, chat: [{ id: "c2", seq: 2, authorKind: "member", authorName: "Alice", body: "Last page", createdAt: "x" }], chatCursor: 2, chatMore: false }));
  await act(async () => button("Load more messages")!.click());
  expect(container.textContent).toContain("Alice: Last page");
  expect(container.textContent).toContain("Sam (guest): Hello");
  expect(button("Load more messages")).toBeNull();
});

it("shows the chat with guests labelled, raises a hand and lets the host lower one or all", async () => {
  h.request.mockImplementation(async (_path: string, method?: string) => (method === "POST" ? {} : view()));
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {} })));
  await flush();
  expect(container.textContent).toContain("Sam (guest): Hello");
  expect(container.textContent).toContain("1. Sam (guest)");
  expect(container.textContent).toContain("kept 365 days");
  await act(async () => button("Raise hand")!.click());
  await act(async () => button("Lower Sam (guest)'s hand")!.click());
  await act(async () => button("Lower all hands")!.click());
  await flush();
  const paths = posts().map((c) => [c[0], c[2]]);
  expect(paths).toContainEqual(["/companies/c1/meetings/m1/occurrences/o1/hands/raise", {}]);
  expect(paths).toContainEqual(["/companies/c1/meetings/m1/occurrences/o1/hands/lower", { participantKey: "g:g1" }]);
  expect(paths).toContainEqual(["/companies/c1/meetings/m1/occurrences/o1/hands/lower", { all: true }]);
});

it("throttles reactions and votes", async () => {
  h.request.mockImplementation(async (_path: string, method?: string) => (method === "POST" ? {} : view({ canHost: false })));
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {} })));
  await flush();
  for (let i = 0; i < 12; i++) await act(async () => button("React: Applause")!.click());
  await flush();
  expect(posts().filter((c) => String(c[0]).endsWith("/reactions"))).toHaveLength(10);
  expect(container.textContent).toContain("Too many reactions");
  await act(async () => button("Salad · 100% (1)")!.click());
  await flush();
  expect(posts().some((c) => String(c[0]).endsWith("/polls/p1/vote") && c[2].choice === 1)).toBe(true);
  expect(button("Start poll")).toBeNull();
});

it("is read-only after the meeting", async () => {
  h.request.mockResolvedValue(view({ state: "ended", live: false, admitted: false, canHost: false, hands: [] }));
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {} })));
  await flush();
  expect(container.textContent).toContain("Ended · chat kept 365 days");
  expect(container.textContent).toContain("Sam (guest): Hello");
  expect(button("Raise hand")).toBeNull();
  expect(button("Send")).toBeNull();
  expect(button("React: Applause")).toBeNull();
});

// Fix round 1: polling pauses in the background and stops after 404 or the
// meeting; a host removes a line.
it("pauses polling in the background, stops after a 404, and lets a host remove a line", async () => {
  vi.useFakeTimers();
  const gets = () => h.request.mock.calls.filter((c) => c[1] !== "POST").length;
  h.request.mockImplementation(async (path: string, method?: string) => (method === "POST" ? {} : path.includes("chatAfter=1") ? view({ pollAfterMs: 2000, chat: [], removed: [1] }) : view({ pollAfterMs: 2000 })));
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {} })));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(gets()).toBe(1);
  expect(container.textContent).toContain("Sam (guest): Hello");
  // In the background: no reads.
  act(() => h.appState.listeners.forEach((l) => l("background")));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10000);
  });
  expect(gets()).toBe(1);
  // Back: read at once and poll again; the re-read drops the removed line.
  act(() => h.appState.listeners.forEach((l) => l("active")));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(gets()).toBe(2);
  expect(container.textContent).not.toContain("Hello");
  // The host removes a line through its own route.
  h.request.mockImplementation(async (_path: string, method?: string) => (method === "POST" ? {} : view({ pollAfterMs: 2000 })));
  act(() => root.unmount());
  root = createRoot(container);
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {} })));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  // Removal asks first: Cancel posts nothing.
  await act(async () => button("Remove message from Sam (guest)")!.click());
  expect(container.textContent).toContain("Remove this message for everyone?");
  await act(async () => button("Cancel")!.click());
  expect(posts().map((c) => c[0])).not.toContain("/companies/c1/meetings/m1/occurrences/o1/chat/c1/remove");
  await act(async () => button("Remove message from Sam (guest)")!.click());
  await act(async () => button("Confirm remove")!.click());
  expect(posts().map((c) => c[0])).toContain("/companies/c1/meetings/m1/occurrences/o1/chat/c1/remove");
  // A 404: one read, then none.
  h.request.mockReset();
  h.request.mockRejectedValue(Object.assign(new Error("Not found"), { status: 404, code: "not_found" }));
  act(() => root.unmount());
  root = createRoot(container);
  act(() => root.render(createElement(MeetingLiveSheet, { company: "c1", meetingId: "m1", occurrenceId: "o1", title: "Review", onClose: () => {} })));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(h.request).toHaveBeenCalledTimes(1);
});
