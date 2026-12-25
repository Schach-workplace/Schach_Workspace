// @vitest-environment happy-dom
// M9-T13.3: make a poll, vote, see the result, close.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MeetingPollsSheet } from "./MeetingPollsSheet";
import { useMeetingLive } from "./useMeetingLive";

const env = vi.hoisted(() => ({ request: vi.fn(), say: vi.fn() }));
vi.mock("../../../client", () => ({ NativeApiError: class extends Error {}, client: { request: env.request } }));
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say, MessageLayer: () => null }));
vi.mock("../../../ui/icons", () => {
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
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => {},
    },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const poll = {
  id: "p1", question: "Lunch?", options: ["Pizza", "Salad"], state: "open", counts: [1, 3], votes: 4, audience: 7, myChoice: -1,
  version: 1, createdAt: "x",
};
const view = (more: Record<string, unknown> = {}) => ({
  occurrenceId: "o", state: "live", live: true, admitted: true, canHost: true, me: { kind: "member", key: "m:me" },
  chat: [], chatCursor: 0, hands: [], polls: [poll], reactions: [], reactionCursor: 0, retentionDays: 365, pollAfterMs: 60_000,
  ...more,
});
const base = "/companies/c/meetings/m/occurrences/o/polls";

let state: ReturnType<typeof view>;
let root: Root;
let host: HTMLElement;
const onClose = vi.fn();
function Page() {
  const live = useMeetingLive({ company: "c", meetingId: "m", occurrenceId: "o" });
  return <MeetingPollsSheet open onClose={onClose} live={live} />;
}
const show = () =>
  act(async () => {
    root.render(<Page />);
    await vi.advanceTimersByTimeAsync(10);
  });
const all = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("[aria-label]")].filter((one) => one.getAttribute("aria-label")?.startsWith(label));
const press = (label: string) =>
  act(async () => {
    const button = all(label).at(-1);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
    await vi.advanceTimersByTimeAsync(500);
  });
const write = (label: string, words: string) =>
  act(async () => {
    const field = all(label).at(-1) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T10:00:00Z") });
  vi.resetAllMocks();
  state = view();
  env.request.mockImplementation(async (_path: string, method?: string) => (method === "POST" ? { poll } : state));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("votes, and says how many voted", async () => {
  await show();
  expect(host.textContent).toContain("4 of 7 voted");
  await press("Salad, 75%, 3 votes");
  expect(posts()).toEqual([[`${base}/p1/vote`, "POST", { choice: 1 }]]);
});

it("refuses a poll with one answer before sending, then starts it", async () => {
  await show();
  await press("New poll");
  await write("Question", "Next date?");
  await write("Option 1", "Monday");
  await press("Start poll");
  expect(posts()).toEqual([]);
  expect(host.textContent).toContain("Give 2 to 10 options.");
  await write("Option 2", "Tuesday");
  await press("Add option");
  await write("Option 3", "Friday");
  await press("Start poll");
  expect(posts()).toEqual([
    [base, "POST", { question: "Next date?", options: ["Monday", "Tuesday", "Friday"], retryKey: expect.any(String) }],
  ]);
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "Poll started" }));
  expect(all("New poll")).toHaveLength(1);
});

it("keeps a typed poll when the form closes", async () => {
  await show();
  await press("New poll");
  await write("Question", "Next date?");
  await press("Close");
  expect(onClose).not.toHaveBeenCalled();
  await press("New poll");
  expect((all("Question").at(-1) as HTMLInputElement).value).toBe("Next date?");
});

it("asks before a poll closes", async () => {
  await show();
  await press("Close poll: Lunch?");
  expect(posts()).toEqual([]);
  expect(host.textContent).toContain("Close this poll?");
  await press("Close poll");
  expect(posts()[0][0]).toBe(`${base}/p1/close`);
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "Poll closed" }));
});

it("shows the result of a closed poll and my choice", async () => {
  state = view({ polls: [{ ...poll, state: "closed", myChoice: 1 }] });
  await show();
  expect(all("Salad: 75%, 3 votes, your choice")).toHaveLength(1);
  expect(host.textContent).toContain("4 of 7 voted. Closed. You chose Salad");
  expect(all("Close poll")).toHaveLength(0);
});

it("gives a participant no New poll and no Close poll", async () => {
  state = view({ canHost: false });
  await show();
  expect(all("New poll")).toHaveLength(0);
  expect(all("Close poll")).toHaveLength(0);
  state = view({ canHost: false, polls: [] });
  await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
  expect(host.textContent).toContain("No polls yet");
});

it("says when the polls could not be read, and tries again", async () => {
  env.request.mockRejectedValueOnce(new Error("No connection"));
  await show();
  expect(host.textContent).toContain("No connection");
  await press("Try again");
  expect(host.textContent).toContain("Lunch?");
});
