// @vitest-environment happy-dom
// T041: what a phone receives and shows in a call, in a room with 25 or 50 people: on the page of the call, in the
// small card, and in the tiles of a group. The rules themselves are checked in meetingStage.test.ts.
import { act, createElement, StrictMode, useEffect, useLayoutEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { syntheticMeeting, type SyntheticMeeting } from "../../../../shared/communication/callCapacity.fixture";
import type { RemoteVideoCap } from "../../../../shared/communication/callAdaptive";
import { useGroupStage } from "../../features/calls/group/useGroupStage";
import { nextCorner, snapCorner } from "./miniPlayerCorner";
import { useCallWindow, useNativeStage } from "./useNativeStage";

const env = vi.hoisted(() => ({ meeting: undefined as any, trackOptions: undefined as unknown }));
vi.mock("@livekit/react-native", () => ({
  isTrackReference: (ref: { publication?: unknown }) => !!ref.publication,
  // As in the library: empty at the first drawing, the tracks come with the first effect
  useTracks: (_sources: unknown, options: unknown) => {
    env.trackOptions = options;
    const [read, setRead] = useState(false);
    useEffect(() => setRead(true), []);
    return read ? env.meeting.refs() : [];
  },
  useRoomContext: () => env.meeting.room,
}));
vi.mock("livekit-client", () => ({ Track: { Source: { Camera: "camera", ScreenShare: "screen_share" } } }));
vi.mock("react-native", () => ({ useWindowDimensions: () => ({ width: 390, height: 844 }) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Window = ReturnType<typeof useCallWindow>;
type Show = "page" | "card" | "group" | "nothing";
const PAGE = 6;
let root: Root;
let meeting: SyntheticMeeting;
let place: Window;
let one: ReturnType<typeof useNativeStage>;
let group: ReturnType<typeof useGroupStage>;
let videoCap: RemoteVideoCap;

const media = () => ({ connected: true, remoteMedia: true, reconnecting: false, failure: "", notice: "", videoCap });
function One({ own, card }: { own: Window; card: boolean }) {
  const now = useNativeStage({
    view: own.view, dispatch: own.dispatch, memory: own.memory, media: media(), prioritizeShare: true, stageOnly: card,
  });
  useLayoutEffect(() => {
    one = now;
  });
  return null;
}
function Group({ own }: { own: Window }) {
  const now = useGroupStage({ window: own, media: media() as never, people: [], nameOf: () => "" });
  useLayoutEffect(() => {
    group = now;
  });
  return null;
}
function Call({ show }: { show: Show }) {
  const own = useCallWindow("call");
  useLayoutEffect(() => {
    place = own;
  });
  if (show === "nothing") return null;
  if (show === "group") return <Group own={own} />;
  // Two places of the app: the page and the card are never the same part
  return <One key={show} own={own} card={show === "card"} />;
}
// Twice: a video that becomes visible is received only after the first drawing
const draw = async (show: Show) => {
  for (let i = 0; i < 2; i++) await act(async () => root.render(createElement(StrictMode, {}, <Call show={show} />)));
};
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const remote = (keys: Iterable<string>) => [...keys].filter((key) => !key.startsWith("p00:")).sort();
const keys = () => group.tiles.map(({ key }) => key);

beforeEach(() => {
  vi.useFakeTimers();
  meeting = env.meeting = syntheticMeeting(25);
  videoCap = "high";
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  expect(meeting.room.listenerCount()).toBe(0);
});

// 25 is the size of the plan, 50 the limit of the product.
it.each([
  [25, 5],
  [50, 9],
])("in a group of %i the phone receives only the pictures of the page, and hears everybody", async (size, pages) => {
  meeting = env.meeting = syntheticMeeting(size);
  await draw("group");
  // A picture on another page is published but not received: the app must still know it
  expect(env.trackOptions).toEqual({ onlySubscribed: false });
  expect(group.inCall).toBe(size);
  expect(new Set(keys()).size).toBe(size);
  expect(Math.ceil(keys().length / PAGE)).toBe(pages);
  await wait(2_000);
  expect(meeting.receiving()).toEqual(remote(group.shown));
  expect(meeting.receiving().length).toBeGreaterThan(0);
  const first = meeting.receiving();
  await act(async () => place.dispatch({ type: "page", page: 1 }));
  await wait(2_000);
  expect(group.page).toBe(1);
  expect(meeting.receiving()).toEqual(remote(group.shown));
  expect(meeting.receiving().length).toBeLessThanOrEqual(PAGE);
  expect(meeting.receiving().some((key) => first.includes(key))).toBe(false);
  expect(meeting.hearing()).toBe(size - 1);
});

it("in a group a weak link shows fewer pictures, then none, and never less sound", async () => {
  await draw("group");
  await wait(2_000);
  expect(remote(group.shown).length).toBeGreaterThan(4);
  videoCap = "low";
  await draw("group");
  expect(remote(group.shown)).toHaveLength(4);
  videoCap = "off";
  await draw("group");
  expect(remote(group.shown)).toEqual([]);
  expect(group.tiles).toHaveLength(25);
  expect(meeting.hearing()).toBe(24);
  // The sign on the tile of another person
  await act(async () => meeting.room.emit("connectionQualityChanged", "poor", meeting.people[3]));
  expect(group.tiles.find(({ key }) => key === "p03:camera")!.weak).toBe(true);
});

it("in a group a shared screen comes first, and the pin goes when its screen ends", async () => {
  await draw("group");
  meeting.share("p23");
  await draw("group");
  expect(keys()[0]).toBe("p23:screen_share");
  expect(group.otherPresents).toBe(true);
  expect(meeting.receiving()).toContain("p23:screen_share");
  await act(async () => place.dispatch({ type: "pin", key: "p23:screen_share" }));
  expect(group.tiles[0].pinned).toBe(true);
  meeting.unshare("p23");
  await draw("group");
  expect(place.view.pinned).toBeUndefined();
  expect(group.otherPresents).toBe(false);
});

it("follows who speaks without jumping", async () => {
  await draw("page");
  await act(async () => meeting.speak("p07"));
  expect(one.layout.stage).toBe("p07:camera");
  await act(async () => meeting.speak("p08"));
  expect(one.layout.stage).toBe("p07:camera");
  await wait(1_200);
  expect(one.layout.stage).toBe("p08:camera");
});

it("shows a shared screen before the pinned person, and the pin again after it", async () => {
  await draw("page");
  await act(async () => place.dispatch({ type: "pin", key: "p01:camera" }));
  expect(one.layout.stage).toBe("p01:camera");
  meeting.share("p23");
  await draw("page");
  expect(one.layout.stage).toBe("p23:screen_share");
  expect(meeting.receiving()).toContain("p23:screen_share");
  meeting.unshare("p23");
  await draw("page");
  expect(one.layout.stage).toBe("p01:camera");
});

it("the small card receives one picture and hears everybody; the pin holds there too", async () => {
  await draw("card");
  await act(async () => meeting.speak("p07"));
  await wait(2_000);
  expect(meeting.receiving()).toEqual(["p07:camera"]);
  expect(meeting.hearing()).toBe(24);
  await act(async () => place.dispatch({ type: "pin", key: "p09:camera" }));
  await wait(2_000);
  expect(meeting.receiving()).toEqual(["p09:camera"]);
});

it("keeps the same person when the call gets small and large again", async () => {
  await draw("page");
  await act(async () => meeting.speak("p07"));
  const { order } = place.memory.current!;
  // Nobody talks while the page changes
  await draw("card");
  expect(one.layout.stage).toBe("p07:camera");
  await draw("nothing");
  await draw("page");
  expect(one.layout.stage).toBe("p07:camera");
  expect(place.memory.current!.order).toEqual(order);
});

it("snaps the card to the nearest corner and goes round all four", () => {
  expect(snapCorner(10, 10, 400, 800)).toBe("top-left");
  expect(snapCorner(390, 790, 400, 800)).toBe("bottom-right");
  const seen = new Set<string>();
  let corner = nextCorner("top-right");
  for (let i = 0; i < 4; i++, corner = nextCorner(corner)) seen.add(corner);
  expect(seen.size).toBe(4);
});

// Phone finding 126: useTracks() starts empty, and the pin was taken away each time the call came back
it.each(["page", "group"] as const)("keeps the pinned person when the %s opens again", async (show) => {
  await draw(show);
  const pinned = show === "group" ? keys()[7]! : one.layout.order[7]!;
  await act(async () => place.dispatch({ type: "pin", key: pinned }));
  await draw("nothing");
  await draw(show);
  expect(place.view.pinned).toBe(pinned);
  expect(place.view.notice).toBe("");
});
