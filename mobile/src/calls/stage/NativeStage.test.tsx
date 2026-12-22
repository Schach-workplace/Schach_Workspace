// @vitest-environment happy-dom
import { act, createElement, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { syntheticMeeting, type SyntheticMeeting } from "../../../../shared/communication/callCapacity.fixture";

const env = vi.hoisted(() => ({
  meeting: undefined as any,
  trackOptions: undefined as any,
  window: { width: 390, height: 844 },
  pan: undefined as any,
  setMicrophone: vi.fn(async (_on: boolean) => {}),
  setCamera: vi.fn(async (_on: boolean, _options?: unknown) => {}),
  camera: false,
}));
vi.mock("@livekit/react-native", async () => ({
  RoomContext: (await import("react")).createContext(undefined),
  VideoTrack: ({ trackRef, objectFit }: any) =>
    createElement("i", { "data-video": `${trackRef.participant.identity}:${trackRef.source}`, "data-fit": objectFit }),
  isTrackReference: (ref: any) => !!ref.publication,
  useTracks: (_sources: unknown, options: unknown) => {
    env.trackOptions = options;
    return env.meeting.refs();
  },
  useRoomContext: () => env.meeting.room,
  useLocalParticipant: () => ({
    isMicrophoneEnabled: true,
    isCameraEnabled: env.camera,
    localParticipant: { setMicrophoneEnabled: env.setMicrophone, setCameraEnabled: env.setCamera },
  }),
}));
vi.mock("livekit-client", () => ({ Track: { Source: { Camera: "camera", ScreenShare: "screen_share" } } }));
vi.mock("react-native", () => {
  const box = ({ children, accessibilityLabel, style }: any) =>
    createElement("div", { "aria-label": accessibilityLabel, "data-style": JSON.stringify(style) }, children);
  return {
    Platform: { OS: "android" },
    NativeModules: {},
    StyleSheet: { create: (style: unknown) => style, absoluteFill: {} },
    Image: () => null,
    PanResponder: {
      create: (config: unknown) => {
        env.pan = config;
        return { panHandlers: {} };
      },
    },
    useWindowDimensions: () => env.window,
    Modal: ({ children }: any) => createElement("section", { role: "dialog" }, children),
    ScrollView: box,
    View: box,
    Text: ({ children, accessibilityLiveRegion }: any) =>
      createElement("span", { "aria-live": accessibilityLiveRegion }, children),
    Pressable: ({ children, onPress, onAccessibilityAction, accessibilityLabel, accessibilityState, disabled }: any) =>
      createElement(
        "button",
        {
          onClick: onPress,
          // A screen reader's custom action, for the test.
          onDoubleClick: () => onAccessibilityAction?.({ nativeEvent: { actionName: "move" } }),
          disabled,
          "aria-label": accessibilityLabel,
          "aria-pressed": accessibilityState?.selected,
        },
        typeof children === "function" ? children({ pressed: false }) : children,
      ),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: any) => createElement("div", {}, children),
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));
vi.mock("../../ConnectUI", () => ({
  Action: ({ title, onPress, disabled }: any) => createElement("button", { onClick: onPress, disabled }, title),
  PersonAvatar: ({ name }: any) => createElement("b", {}, name),
}));
vi.mock("../../ConnectPresentation", () => ({
  CallIconButton: ({ label, onPress }: any) => createElement("button", { onClick: onPress, "aria-label": label }),
}));

import { NativeCallStage } from "../devices/NativeCallStage";
import { NativeMiniPlayer } from "./NativeMiniPlayer";
import { nextCorner, snapCorner, type Corner } from "./miniPlayerCorner";
import { initialStageView } from "../../../../shared/communication/callLayout";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let meeting: SyntheticMeeting;
const render = (node: React.ReactNode) => act(async () => root.render(node));
const button = (label: string) => {
  const found = [...container.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);
  if (!found) throw new Error(`No button ${label}: ${container.textContent}`);
  return found;
};
const press = (label: string) => act(async () => button(label).click());
const videos = () => [...container.querySelectorAll("[data-video]")].map((e) => e.getAttribute("data-video")!);
const pins = () => [...container.querySelectorAll("button")].filter((b) => /^(Unp|P)in /.test(b.getAttribute("aria-label") ?? "")).length;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  meeting = env.meeting = syntheticMeeting(25);
  env.window = { width: 390, height: 844 };
  env.setMicrophone.mockClear();
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  expect(meeting.room.listenerCount()).toBe(0);
});

// 25 is the plan's gate size, 50 the product limit.
it.each([
  [25, 7],
  [50, 13],
])("pages a %i-person meeting on a phone and receives only the videos on screen", async (size, pages) => {
  meeting = env.meeting = syntheticMeeting(size);
  await render(createElement(StrictMode, {}, createElement(NativeCallStage, { facing: "user" })));
  expect(env.trackOptions).toEqual({ onlySubscribed: false });
  expect(container.textContent).toContain(`${size} people`);
  expect(container.querySelector('[data-video]')?.getAttribute("data-fit")).toBe("contain");
  await press("Gallery view");
  expect(pins()).toBe(4);
  expect(container.textContent).toContain(`Page 1 of ${pages}`);
  await wait(2_000);
  expect(meeting.receiving()).toEqual(videos().filter((v) => v !== "p00:camera").sort());
  expect([...container.querySelectorAll('[data-video]')].every((tile) => tile.getAttribute("data-fit") === "contain")).toBe(true);
  await press("Next page");
  expect(container.textContent).toContain(`Page 2 of ${pages}`);
  await wait(2_000);
  expect(meeting.receiving().length).toBeLessThanOrEqual(4);
  expect(meeting.hearing()).toBe(size - 1);
  // On its side: six tiles.
  env.window = { width: 844, height: 390 };
  await render(createElement(StrictMode, {}, createElement(NativeCallStage, { facing: "user" })));
  expect(pins()).toBe(6);
  expect([...container.querySelectorAll('[data-video]')].every((tile) => tile.getAttribute("data-fit") === "contain")).toBe(true);
});

it("follows the speaker steadily, shows a share fitted and pins", async () => {
  const stage = () => createElement(NativeCallStage, { facing: "user" });
  await render(stage());
  await act(async () => meeting.speak("p07"));
  expect(videos()[0]).toBe("p07:camera");
  await act(async () => meeting.speak("p08"));
  expect(videos()[0]).toBe("p07:camera");
  await wait(1_200);
  expect(videos()[0]).toBe("p08:camera");
  meeting.share("p11");
  await render(stage());
  // The share was published off screen; showing it subscribes it at once.
  await render(stage());
  expect(videos()[0]).toBe("p11:screen_share");
  expect(container.querySelector('[data-video="p11:screen_share"]')?.getAttribute("data-fit")).toBe("contain");
  await press("Pin Person 8");
  expect(videos()[0]).toBe("p08:camera");
  expect(button("Unpin Person 8").getAttribute("aria-pressed")).toBe("true");
});

it("focuses a meeting screen over a pinned camera and restores the gallery page", async () => {
  const stage = () => createElement(NativeCallStage, { facing: "user", prioritizeShare: true });
  await render(stage());
  await press("Gallery view");
  await press("Pin Person 1");
  await press("Next page");
  expect(container.textContent).toContain("Page 2 of 7");

  meeting.share("p23");
  await render(stage());
  await render(stage());
  expect(videos()[0]).toBe("p23:screen_share");
  expect(meeting.receiving()).toContain("p23:screen_share");

  meeting.unshare("p23");
  await render(stage());
  expect(button("Gallery view").getAttribute("aria-pressed")).toBe("true");
  expect(container.textContent).toContain("Page 2 of 7");
  await press("Previous page");
  expect(button("Unpin Person 1")).toBeTruthy();
});

it("keeps the audio and drops video on a weak link", async () => {
  const stage = (videoCap: "high" | "low" | "off") =>
    createElement(NativeCallStage, { facing: "user", media: { reconnecting: false, videoCap } });
  env.window = { width: 1024, height: 900 };
  await render(stage("high"));
  await press("Gallery view");
  await render(stage("low"));
  expect(container.textContent).toContain("Your connection is weak: less video");
  expect(videos().filter((v) => v !== "p00:camera").length).toBe(4);
  expect(container.textContent).toContain("Video paused");
  await render(stage("off"));
  expect(container.textContent).toContain("Your connection is weak: audio only");
  expect(videos()).toEqual(["p00:camera"]);
  expect(pins()).toBe(12);
  expect(meeting.hearing()).toBe(24);
  await act(async () => meeting.room.emit("connectionQualityChanged", "poor", meeting.people[0]));
  expect(container.textContent).toContain("You: Weak connection");
});

it("gives meetings a place for hands, roles and host controls", async () => {
  const mute = vi.fn();
  await render(
    createElement(NativeCallStage, {
      facing: "user",
      slots: {
        priority: ["p22"],
        tileBadge: (person) => person.identity === "p22" && "Hand raised",
        tileActions: (person) =>
          !person.local && createElement("button", { onClick: () => mute(person.identity) }, `Mute ${person.name}`),
        toolbar: createElement("button", {}, "Raise hand"),
      },
    }),
  );
  await press("Gallery view");
  expect(container.textContent).toContain("Hand raised");
  await press("Mute Person 22");
  expect(mute).toHaveBeenCalledWith("p22");
  expect(() => button("Mute You")).toThrow();
  expect(button("Raise hand")).toBeTruthy();
});

it("shows only the stage in the mini-player, mutes, returns, leaves and moves", async () => {
  const onReturn = vi.fn();
  const onLeave = vi.fn();
  const onUserChanged = vi.fn();
  const dispatch = vi.fn();
  function Mini({ view, video, paused }: { view: typeof initialStageView; video: boolean; paused: boolean }) {
    const [corner, setCorner] = useState<Corner>("top-right");
    return createElement(NativeMiniPlayer, {
      name: "Planning", status: "Connected", video, facing: "user", onUserChanged, onReturn, onLeave,
      hasCamera: video, cameraPaused: paused, corner, onCorner: setCorner,
      stage: { view, dispatch, media: { videoCap: "high" } },
    });
  }
  const mini = (view = initialStageView, video = true, paused = false) => createElement(Mini, { view, video, paused });
  env.camera = false;
  await render(mini());
  await act(async () => meeting.speak("p07"));
  await wait(2_000);
  expect(videos()).toEqual(["p07:camera"]);
  expect(container.querySelector('[data-video="p07:camera"]')?.getAttribute("data-fit")).toBe("contain");
  expect(meeting.receiving()).toEqual(["p07:camera"]);
  expect(meeting.hearing()).toBe(24);
  // The pin made on the full stage holds here too.
  await render(mini({ ...initialStageView, pinned: "p09:camera" }));
  await render(mini({ ...initialStageView, pinned: "p09:camera" }));
  expect(videos()).toEqual(["p09:camera"]);
  expect([...container.querySelectorAll("[aria-live]")].map((e) => e.textContent)).toContain("Connected");
  await press("Mute microphone");
  expect(onUserChanged).toHaveBeenLastCalledWith("microphone");
  expect(env.setMicrophone).toHaveBeenCalledWith(false);
  // The card always says what the camera does, and can change it.
  expect(container.textContent).toContain("Your camera is off");
  await render(mini(initialStageView, true, true));
  expect(container.textContent).toContain("Camera paused while minimized");
  await press("Start camera");
  expect(onUserChanged).toHaveBeenLastCalledWith("camera");
  expect(env.setCamera).toHaveBeenLastCalledWith(true, { facingMode: "user" });
  env.camera = true;
  await render(mini(initialStageView, true, false));
  expect(container.textContent).toContain("Your camera is on");
  await press("Stop camera");
  expect(env.setCamera).toHaveBeenLastCalledWith(false, { facingMode: "user" });
  env.camera = false;
  await press("Return to the call with Planning");
  expect(onReturn).toHaveBeenCalledTimes(1);
  await press("Leave call");
  expect(onLeave).toHaveBeenCalledTimes(1);
  // Dragging is optional: there is a screen reader action for it.
  const style = () => container.querySelector('[aria-label="Minimized call"]')!.getAttribute("data-style")!;
  expect(style()).toContain('"top":80');
  await act(async () =>
    void button("Return to the call with Planning").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
  );
  expect(style()).toContain('"bottom":88');
  await act(async () => env.pan.onPanResponderRelease({}, { moveX: 20, moveY: 30 }));
  expect(style()).toMatch(/"top":80.*"left":12/);
  expect(env.pan.onMoveShouldSetPanResponder({}, { dx: 3, dy: 4 })).toBe(false);
  // Audio calls and the background show no video.
  await render(mini(initialStageView, false));
  expect(videos()).toEqual([]);
  expect(container.textContent).not.toContain("camera");
});

it("keeps the same person on the stage and the tiles in place when the call is minimized and opened again", async () => {
  const memory = { current: undefined } as any;
  const window = { view: initialStageView, dispatch: () => {}, memory };
  await render(createElement(NativeCallStage, { key: "full", facing: "user", window }));
  await act(async () => meeting.speak("p07"));
  const order = memory.current.order;
  // Nobody talks while the screen changes.
  await render(
    createElement(NativeMiniPlayer, {
      key: "mini", name: "Planning", status: "Connected", video: true, facing: "user", stage: window,
      hasCamera: true, cameraPaused: false, corner: "top-right", onCorner: () => {}, onReturn: () => {}, onLeave: () => {},
    }),
  );
  expect(videos()).toEqual(["p07:camera"]);
  await render(createElement(NativeCallStage, { key: "again", facing: "user", window }));
  expect(videos()[0]).toBe("p07:camera");
  expect(memory.current.order).toEqual(order);
});

it("snaps the card to the nearest corner and goes round all four", () => {
  expect(snapCorner(10, 10, 400, 800)).toBe("top-left");
  expect(snapCorner(390, 790, 400, 800)).toBe("bottom-right");
  const seen = new Set<string>();
  let corner = nextCorner("top-right");
  for (let i = 0; i < 4; i++, corner = nextCorner(corner)) seen.add(corner);
  expect(seen.size).toBe(4);
});
