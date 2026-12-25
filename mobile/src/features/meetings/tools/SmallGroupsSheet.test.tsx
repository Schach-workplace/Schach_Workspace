// @vitest-environment happy-dom
// M9-T13.4: a host splits, opens, moves, writes and closes. A participant sees the room and goes back.
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseBreakouts } from "../../../../../shared/communication/breakouts";
import { NativeApiError } from "../../../client";
import { SmallGroupLine } from "./SmallGroupLine";
import { SmallGroupsSheet } from "./SmallGroupsSheet";

const env = vi.hoisted(() => ({ request: vi.fn(), say: vi.fn(), key: 0 }));
vi.mock("@livekit/react-native", () => ({ useLocalParticipant: () => ({}) }));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.key}` }));
vi.mock("../../../client", () => {
  class NativeApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { NativeApiError, client: { request: env.request, requestCall: env.request } };
});
vi.mock("../../../realtime", () => ({ acquireRealtime: () => null }));
vi.mock("../../shell/unsavedForm", () => ({ useUnsavedForm: () => () => {} }));
vi.mock("../../../ui/Avatar", () => ({ Avatar: () => null }));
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

const BASE = "/companies/co/meetings/m1/occurrences/o1/breakouts";
const people = [
  { kind: "member", id: "me", name: "Hana", role: "host" },
  { kind: "member", id: "ana", name: "Ana", role: "participant", generation: 5 },
  { kind: "member", id: "old", name: "Olaf", role: "participant", supported: false },
];
const view = (more: Record<string, unknown> = {}) => ({
  meetingId: "m1", occurrenceId: "o1", callId: "c1", state: "none", generation: 1, version: 0, canManage: true,
  me: { place: "main", generation: 0 }, serverTime: "2026-12-24T10:00:00Z", people, ...more,
});
const opened = (more: Record<string, unknown> = {}) =>
  view({
    state: "open", version: 2, rooms: [{ id: "r1", name: "Room 1" }, { id: "r2", name: "Room 2" }],
    people: people.map((one) => (one.id === "ana" ? { ...one, roomId: "r1", inRoom: true } : one)), ...more,
  });

let state: Record<string, unknown>;
let root: Root;
let host: HTMLElement;
const onClose = vi.fn();
function Page() {
  const [now, setNow] = useState(() => parseBreakouts(state)!);
  const showNext = (next: typeof now) => {
    setNow(next);
    return false;
  };
  return (
    <>
      <SmallGroupLine company="co" state={{ view: now, moving: false, show: showNext }} />
      <SmallGroupsSheet open onClose={onClose} company="co" view={now} onView={setNow} />
    </>
  );
}
const show = () => act(async () => root.render(<Page />));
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
    const field = all(label).at(-1) as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const posts = () => env.request.mock.calls.filter(([, method]) => method === "POST").map(([path, , body]) => ({ path, body }));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T10:00:00Z") });
  vi.resetAllMocks();
  env.key = 0;
  state = view();
  env.request.mockImplementation(async (_path: string, method?: string) => (method === "POST" ? { breakouts: state } : state));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("splits the people, opens the rooms and moves a person", async () => {
  await show();
  expect(all("Open rooms")).toHaveLength(0);
  await press("Split evenly");
  expect(posts()).toEqual([]);
  state = opened();
  await press("Open rooms");
  expect(posts().map(({ path }) => path)).toEqual([BASE, `${BASE}/open`]);
  expect(posts()[0].body.rooms.map((room: { people: unknown }) => room.people)).toEqual([[{ kind: "member", id: "ana" }], []]);
  expect(host.textContent).toContain("Their app stays in the main room");
  expect(all("Olaf")[0].getAttribute("role")).not.toBe("button");
  await press("Ana, Choose another room");
  expect(host.textContent).toContain("Move Ana");
  await press("Room 2");
  expect(posts().at(-1)).toEqual({ path: `${BASE}/move`, body: { kind: "member", id: "ana", roomId: "r2", generation: 5 } });
});

it("moves a person in the plan without asking the server", async () => {
  await show();
  await press("Split evenly");
  await press("Ana, Choose another room");
  await press("Room 2");
  expect(posts()).toEqual([]);
  await press("Open rooms");
  expect(posts()[0].body.rooms.map((room: { people: unknown[] }) => room.people.length)).toEqual([0, 1]);
});

it("names the people who stayed in the main room", async () => {
  await show();
  await press("Split evenly");
  state = opened();
  env.request.mockImplementation(async () => ({ breakouts: state, stayed: [{ kind: "member", id: "ana" }] }));
  await press("Open rooms");
  expect(host.textContent).toContain("Still in the main room: Ana.");
});

it("says why the rooms do not open", async () => {
  state = view({ callId: "" });
  await show();
  await press("Split evenly");
  await press("Open rooms");
  expect(posts()).toEqual([]);
  expect(host.textContent).toContain("Start the meeting first.");
});

it("explains a room with only guests, and reads the rooms again", async () => {
  await show();
  await press("Split evenly");
  env.request.mockImplementation(async (_path: string, method?: string) => {
    if (method === "POST") throw new NativeApiError(409, "breakout_guest_alone", "Guests alone");
    return state;
  });
  await press("Open rooms");
  expect(host.textContent).toContain("Put at least one person of the company in every room that has a guest.");
  expect(env.request.mock.calls.at(-1)).toEqual([BASE]);
});

it("writes to all rooms with the same key after a lost answer", async () => {
  state = opened();
  await show();
  await press("Send to all rooms");
  expect(host.textContent).toContain("Write a message first.");
  await write("Message to all rooms", "Five minutes");
  env.request.mockRejectedValueOnce(new Error("Lost answer"));
  await press("Send to all rooms");
  await press("Send to all rooms");
  const [first, second] = posts();
  expect(first).toEqual({ path: `${BASE}/announce`, body: { generation: 1, retryKey: expect.any(String), text: "Five minutes" } });
  expect(second).toEqual(first);
  expect((all("Message to all rooms")[0] as HTMLTextAreaElement).value).toBe("");
});

it("closes the rooms with a countdown and keeps them open again", async () => {
  state = opened();
  await show();
  await press("Close rooms");
  expect(posts()).toEqual([]);
  state = opened({ closesAt: "2026-12-24T10:01:00Z" });
  await press("Close in 1 minute");
  expect(posts().at(-1)).toEqual({ path: `${BASE}/close`, body: { generation: 1, afterSeconds: 60 } });
  expect(host.textContent).toContain("Rooms close in");
  state = opened();
  await press("Keep open");
  expect(posts().at(-1)).toEqual({ path: `${BASE}/close`, body: { generation: 1, cancel: true } });
  expect(host.textContent).not.toContain("Rooms close in");
  await press("Close rooms");
  await press("Close now");
  expect(posts().at(-1)).toEqual({ path: `${BASE}/close`, body: { generation: 1 } });
});

it("shows a participant the room, the time and the newest message, and takes them back", async () => {
  state = opened({
    canManage: false, closesAt: "2026-12-24T10:01:05Z", me: { place: "room", roomId: "r2", roomName: "Room 2", generation: 4, canReturn: true },
    announcements: [{ id: "n", text: "Wrap up", authorName: "Hana" }],
  });
  await show();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  for (const words of ["Room 2", "Rooms close in 1:05", "Hana: Wrap up"]) expect(host.textContent).toContain(words);
  await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
  expect(host.textContent).toContain("Rooms close in 1:00");
  state = opened({ canManage: false });
  await press("Go back to the main room");
  expect(posts()).toEqual([{ path: `${BASE}/return`, body: { generation: 4 } }]);
  expect(host.textContent).toContain("Main room");
});
