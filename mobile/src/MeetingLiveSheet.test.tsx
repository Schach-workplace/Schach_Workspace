// @vitest-environment happy-dom
// T040 on mobile: the members' meeting chat sheet: chat with guests labelled,
// hand raise and host lowering, throttled reactions, votes, and a read-only
// view after the meeting.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ request: vi.fn() }));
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
vi.mock("./GluestackUI", () => ({
  Text: ({ children, accessibilityLabel }: any) => createElement("span", { "aria-label": accessibilityLabel }, children),
  Box: ({ children, accessibilityLabel }: any) => createElement("div", { "aria-label": accessibilityLabel }, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) =>
    createElement("input", { "aria-label": accessibilityLabel, value, onChange: (e: any) => onChangeText(e.target.value) }),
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
});

async function flush() {
  for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve());
}
const button = (label: string) => container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
const posts = () => h.request.mock.calls.filter((c) => c[1] === "POST");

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
