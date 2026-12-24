// @vitest-environment happy-dom
// C-CALL-07: the tiles of a group call for 1, 2, 6 and 9 people, the pages, the pin and the word of each person.
import { act, createElement, type ReactNode, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tileKey } from "../../../../../shared/communication/callLayout";
import type { CallPerson } from "../engine/callPeople";
import { useCallWindow } from "../../../calls/stage/useNativeStage";
import { groupLine, largeTile, matchPeople, type GroupTile } from "./groupModel";
import { GroupStage } from "./GroupStage";
import { useGroupStage } from "./useGroupStage";

const env = vi.hoisted(() => ({
  refs: [] as { participant: Record<string, unknown>; source: string }[],
  room: { on() {}, off() {} } as unknown,
  tapped: [] as string[],
}));
vi.mock("livekit-client", () => ({ Track: { Source: { Camera: "camera", ScreenShare: "screen_share" } } }));
vi.mock("@livekit/react-native", () => ({
  VideoTrack: () => null,
  isTrackReference: () => false,
  useRoomContext: () => env.room,
  useTracks: () => env.refs,
}));
vi.mock("../../../../../shared/communication/callStage", async (original) => ({
  ...(await original<typeof import("../../../../../shared/communication/callStage")>()),
  startStageSession: () => ({ want() {}, hold() {}, stop() {} }),
}));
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
    // The web part measures itself, which a test page cannot do
    ScrollView: ({ children }: { children?: ReactNode }) => createElement("div", {}, children),
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NAMES: Record<string, string> = Object.fromEntries(
  Array.from({ length: 12 }, (_, index) => [`u${index}`, `Person${index} Rao`]),
);
const media = { connected: true, remoteMedia: true, reconnecting: false, failure: "", notice: "" };
const camera = (identity: string, name: string, isLocal = false) => ({
  participant: { identity, name, isLocal, isMicrophoneEnabled: true },
  source: "camera",
});
const inRoom = (count: number) => [
  camera("m_me", "Rohan Mehta", true),
  ...Array.from({ length: count - 1 }, (_, index) => camera(`m_${index}`, NAMES[`u${index}`])),
];

let root: Root;
let host: HTMLDivElement;
let place: ReturnType<typeof useCallWindow>;
function Stage({ people, own }: { people: CallPerson[]; own: ReturnType<typeof useCallWindow> }) {
  const stage = useGroupStage({ window: own, media, people, nameOf: (id) => NAMES[id] ?? "" });
  return (
    <GroupStage
      tiles={stage.tiles}
      page={stage.page}
      onPage={(page) => own.dispatch({ type: "page", page })}
      onTile={({ key }) => env.tapped.push(key)}
      shown={stage.shown}
    />
  );
}
// The window outlives the stage, as in the app: making the call small takes the stage away
function Call({ people }: { people: CallPerson[] }) {
  const own = useCallWindow("call");
  useLayoutEffect(() => {
    place = own;
  });
  return own.minimized ? null : <Stage people={people} own={own} />;
}
const show = (people: CallPerson[] = []) => act(async () => root.render(<Call people={people} />));
const page = (number: number) => host.querySelector(`[data-testid="group-page-${number}"]`);
const labels = (within: ParentNode | null = host) =>
  [...(within?.querySelectorAll('[data-testid^="group-tile-"]') ?? [])].map((tile) => tile.getAttribute("aria-label") ?? "");
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  env.tapped = [];
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it.each([
  [1, [1]],
  [2, [2]],
  [6, [6]],
  [9, [6, 3]],
])("shows %i people, six on a page", async (count, pages) => {
  env.refs = inRoom(count);
  await show();
  expect(labels()).toHaveLength(count);
  pages.forEach((size, index) => expect(labels(page(index + 1))).toHaveLength(size));
  expect(page(pages.length + 1)).toBeNull();
  if (pages.length === 1) expect(host.textContent).not.toContain("Page");
  else expect(host.textContent).toContain(`Page 1 of ${pages.length}`);
  // I am always the last
  expect(labels().at(-1)).toMatch(/^You,/);
});

it("turns the page", async () => {
  env.refs = inRoom(9);
  await show();
  await act(async () => host.querySelector<HTMLElement>('[aria-label="Next page"]')!.click());
  expect(host.textContent).toContain("Page 2 of 2");
  expect(host.querySelector('[aria-label="Next page"]')).toBeNull();
});

it("keeps the pinned person first, also after the call was small", async () => {
  env.refs = inRoom(9);
  await show();
  await act(async () => place.dispatch({ type: "pin", key: tileKey("m_7", "camera") }));
  expect(labels(page(1))[0]).toContain("Person7 Rao");
  expect(labels(page(1))[0]).toContain("pinned");
  await act(async () => place.setMinimized(true));
  expect(labels()).toHaveLength(0);
  await act(async () => place.setMinimized(false));
  expect(labels(page(1))[0]).toContain("Person7 Rao");
  expect(labels(page(1))[0]).toContain("pinned");
});

it("says on each tile where the person is, and takes away who does not come", async () => {
  env.refs = inRoom(1);
  await show([
    { userId: "u1", state: "ringing" },
    { userId: "u2", state: "connecting" },
    { userId: "u3", state: "declined" },
    { userId: "u4", state: "did_not_answer" },
    { userId: "u5", state: "left" },
  ]);
  expect(labels()).toHaveLength(5);
  expect(labels()[1]).toContain("ringing"); // after the person who connects already
  for (const words of ["Person2 Rao, connecting", "Person3 Rao, declined", "Person4 Rao, did not answer"])
    expect(host.querySelector(`[aria-label="${words}"]`)).not.toBeNull();
  await wait(5000);
  expect(labels()).toHaveLength(3);
  expect(host.textContent).not.toContain("declined");
  expect(labels()[1]).toContain("ringing"); // after the person who connects already
});

it("gives a person who answers the place of the ringing tile, and only one tile", async () => {
  env.refs = inRoom(1);
  const ringing: CallPerson[] = ["u0", "u1", "u2"].map((userId) => ({ userId, state: "ringing" }));
  await show(ringing);
  env.refs = [camera("m_me", "Rohan Mehta", true), camera("m_x", NAMES.u1)];
  await show(ringing);
  const now = labels();
  expect(now).toHaveLength(4);
  expect(now[1]).toContain("Person1 Rao");
  expect(now[1]).toContain("mic on");
  await act(async () => host.querySelector<HTMLElement>('[data-testid="group-tile-u1"]')!.click());
  expect(env.tapped).toEqual([tileKey("m_x", "camera")]);
});

it("does not say who it is when two people have the same name", () => {
  const { users, away } = matchPeople(
    [{ identity: "m_1", name: "Asha Rao" }],
    [
      { userId: "a", state: "ringing" },
      { userId: "b", state: "in_call" },
    ],
    () => "Asha Rao",
  );
  expect(users.get("m_1")).toEqual({ userId: "", state: "in_call" });
  expect(away).toEqual([{ userId: "a", name: "Asha Rao", state: "ringing" }]);
});

it("shows one large person: a shared screen, the pin, who spoke last, never me", () => {
  const tile = (key: string, change: Partial<GroupTile> = {}, local = false, source = "camera") =>
    ({ key, person: { local, source }, pinned: false, ...change }) as GroupTile;
  const me = tile("me", {}, true);
  const [a, b] = [tile("a"), tile("b")];
  const pinned = tile("p", { pinned: true });
  const screen = tile("s", {}, false, "screen_share");
  expect(largeTile([a, b, me], "")).toBe(a);
  expect(largeTile([a, b, me], "b")).toBe(b);
  expect(largeTile([a, b, pinned, me], "b")).toBe(pinned);
  expect(largeTile([a, pinned, screen, me], "a")).toBe(screen);
  expect(largeTile([me], "me")).toBeUndefined();
});

it("says who is called, then the time", () => {
  const facts = { word: "ringing" as const, answeredAt: null };
  expect(groupLine({ facts, ringing: 3, inCall: 1, clock: "" })).toBe("Calling 3 people");
  expect(groupLine({ facts, ringing: 1, inCall: 1, clock: "" })).toBe("Calling 1 person");
  expect(groupLine({ facts: { word: "", answeredAt: 1 }, ringing: 1, inCall: 3, clock: "4:12" })).toBe("4:12, 3 people");
  expect(groupLine({ facts: null, ringing: 0, inCall: 1, clock: "" })).toBe("Connecting");
  expect(groupLine({ facts, ringing: 0, inCall: 1, clock: "" })).toBe("Nobody has answered yet");
  expect(groupLine({ facts, ringing: 0, inCall: 2, clock: "0:05", place: "Huddle" })).toBe("Huddle, 0:05, 2 people");
  expect(groupLine({ facts, ringing: 2, inCall: 3, clock: "4:12", trouble: "Reconnecting…" })).toBe("Reconnecting…");
});
