// @vitest-environment happy-dom
// M9-T12.2, M9-T13.3: a participant sees no tool of the host, the hand changes its word, reactions have a limit.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MeetingReaction } from "../../../../../shared/communication/meetingLive";
import { MeetingToolsSheet, type MeetingToolsSheetProps } from "./MeetingToolsSheet";
import { TileReaction, reactionOf } from "./TileReaction";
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

const myHand = { position: 1, participantKey: "m:me", kind: "member", name: "Me", mine: true };
const view = (more: Record<string, unknown> = {}) => ({
  occurrenceId: "o", state: "live", live: true, admitted: true, canHost: false, me: { kind: "member", key: "m:me" },
  chat: [], chatCursor: 0, hands: [], polls: [], reactions: [], reactionCursor: 0, retentionDays: 365, pollAfterMs: 60_000, ...more,
});

let state: ReturnType<typeof view>;
let root: Root;
let host: HTMLElement;
const onClose = vi.fn();
const nothing = () => {};
function Page(props: Partial<MeetingToolsSheetProps>) {
  const live = useMeetingLive({ company: "c", meetingId: "m", occurrenceId: "o" });
  return (
    <MeetingToolsSheet open onClose={onClose} live={live} onPeople={nothing} onChat={nothing} onNotes={nothing}
      onPolls={nothing} {...props} />
  );
}
const show = (props: Partial<MeetingToolsSheetProps> = {}) =>
  act(async () => {
    root.render(<Page {...props} />);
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
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T10:00:00Z") });
  vi.resetAllMocks();
  state = view();
  env.request.mockImplementation(async (_path: string, method?: string) => (method === "POST" ? {} : state));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("shows a participant only what works for them", async () => {
  await show();
  for (const label of ["People", "Meeting chat", "Raise hand", "My notes", "Polls"]) expect(all(label)).toHaveLength(1);
  for (const label of ["Record", "Invite", "Share link", "Small groups", "Ask to present", "Captions"])
    expect(all(label)).toHaveLength(0);
});

it("shows the tools of a host, who waits and new messages", async () => {
  const onPress = vi.fn();
  await show({ waiting: 2, onInvite: nothing, onShareLink: nothing, onSmallGroups: nothing, recording: { running: false, onPress } });
  for (const label of ["People, 2 waiting", "Invite", "Share link", "Small groups"]) expect(all(label)).toHaveLength(1);
  await press("Record");
  expect(onPress).toHaveBeenCalledOnce();
  await show({ recording: { running: true, onPress } });
  expect(all("Stop recording")).toHaveLength(1);
  state = view({ chatCursor: 1, chat: [{ id: "l", seq: 1, authorKind: "guest", authorName: "Sam", body: "Hi", createdAt: "x" }] });
  await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
  expect(all("Meeting chat, New messages")).toHaveLength(1);
});

it("raises the hand, closes, and offers Lower hand after that", async () => {
  await show();
  state = view({ hands: [myHand] });
  await press("Raise hand");
  expect(posts()[0][0]).toBe("/companies/c/meetings/m/occurrences/o/hands/raise");
  expect(env.say).toHaveBeenCalledWith({ kind: "done", title: "Hand raised" });
  expect(onClose).toHaveBeenCalledOnce();
  expect(all("Raise hand")).toHaveLength(0);
  state = view();
  await press("Lower hand");
  expect(posts()[1][0]).toBe("/companies/c/meetings/m/occurrences/o/hands/lower");
});

it("keeps the sheet open and says why when the hand was not raised", async () => {
  await show();
  env.request.mockRejectedValue(new Error("No connection"));
  await press("Raise hand");
  expect(onClose).not.toHaveBeenCalled();
  expect(host.textContent).toContain("No connection");
});

it("sends a reaction and says when there are too many", async () => {
  await show();
  for (let i = 0; i < 12; i++) await press("React: Applause");
  expect(posts()).toHaveLength(10);
  expect(posts()[0][2]).toEqual({ emoji: "👏" });
  expect(host.textContent).toContain("Wait a few seconds");
});

it("offers no hand and no reactions after the meeting", async () => {
  state = view({ state: "ended", live: false, admitted: false, pollAfterMs: 0 });
  await show();
  expect(all("Raise hand")).toHaveLength(0);
  expect(all("React:")).toHaveLength(0);
  expect(all("Meeting chat")).toHaveLength(1);
});

it("puts the newest reaction on the tile of the person who sent it", async () => {
  const one = (more: Partial<MeetingReaction>): MeetingReaction => ({
    seq: 1, emoji: "👏", kind: "member", name: "Alice", guest: false, mine: false, at: "", ...more,
  });
  const list = [
    one({ userId: "alice" }),
    one({ seq: 2, userId: "alice", emoji: "🎉" }),
    one({ seq: 3, kind: "guest", guest: true, name: "Sam" }),
    one({ seq: 4, mine: true, userId: "me" }),
  ];
  expect(reactionOf(list, { userId: "alice" })?.seq).toBe(2);
  expect(reactionOf(list, { guestName: "Sam" })?.seq).toBe(3);
  expect(reactionOf(list, { mine: true })?.seq).toBe(4);
  expect(reactionOf(list, { userId: "ben" })).toBeUndefined();
  await act(async () => root.render(<TileReaction reaction={list[1]} />));
  expect(all("Alice: Celebrate")).toHaveLength(1);
  expect(host.textContent).toBe("🎉");
});

it("tells a problem above the reactions, so that no button moves while the person taps", async () => {
  await show();
  env.request.mockImplementation(async (_path: string, method?: string) => {
    if (method === "POST") throw Object.assign(new Error("x"), { code: "reaction_rate_limited", status: 429 });
    return state;
  });
  await press("React: Applause");
  const said = [...host.querySelectorAll("*")].find((one) => !one.children.length && /few seconds/.test(one.textContent ?? ""));
  expect(said).toBeDefined();
  expect(said!.compareDocumentPosition(all("React: Applause")[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
