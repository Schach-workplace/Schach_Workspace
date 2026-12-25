// @vitest-environment happy-dom
// C-CALL-03: without a camera there are initials, never black, and the picture keeps its size.
// C-CALL-04: the Present button in all its states.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StagePerson } from "../../../../../shared/communication/callLayout";
import type { ScreenShare } from "../engine/useScreenShare";
import { CallControls } from "../parts/CallControls";
import { CallScreen } from "./CallScreen";
import { VideoStage, type VideoStageProps } from "./VideoStage";

vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("@livekit/react-native", () => ({
  VideoTrack: ({ trackRef, objectFit, mirror }: { trackRef: { id: string }; objectFit: string; mirror: boolean }) =>
    createElement("video", { "data-track": trackRef.id, "data-fit": objectFit, "data-mirror": String(mirror) }),
  isTrackReference: (ref: { publication?: unknown }) => !!ref.publication,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: 1 }),
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => undefined,
    },
  };
});

const aditi = { id: "u2", name: "Aditi Rao" };
const one = (key: string, changes: Partial<StagePerson> = {}): StagePerson => ({
  key,
  identity: key,
  name: key,
  label: key,
  local: false,
  source: "camera",
  hasVideo: true,
  micOff: false,
  ...changes,
});
const me = (changes: Partial<StagePerson> = {}) => one("me", { name: "You", local: true, ...changes });

function stageOf(people: StagePerson[], signals: Partial<VideoStageProps["stage"]["signals"]> = {}) {
  return {
    people: new Map(people.map((person) => [person.key, person])),
    refs: new Map(people.map((person) => [person.key, { id: person.key, publication: person.hasVideo ? { trackSid: person.key, track: {} } : undefined }])),
    video: { show: new Set(people.filter((person) => person.hasVideo).map((person) => person.key)) },
    signals: { quality: new Map(), ...signals },
  } as unknown as VideoStageProps["stage"];
}

let root: Root;
let host: HTMLElement;
const show = (element: ReactElement) => act(async () => root.render(element));
const onOwnCamera = vi.fn();
const video = (stage: VideoStageProps["stage"], more: Partial<VideoStageProps> = {}) => (
  <VideoStage person={aditi} stage={stage} foreground facing="user" onOwnCamera={onOwnCamera} {...more} />
);
const tile = (id: string) => {
  const found = host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!found) throw new Error(`No ${id} in ${host.innerHTML}`);
  return found;
};
const tracks = () => [...host.querySelectorAll("video")].map((track) => track.getAttribute("data-track"));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

describe("the pictures", () => {
  it("shows the other person large and me small and mirrored", async () => {
    await show(video(stageOf([one("aditi"), me()])));
    expect(tracks()).toEqual(["aditi", "me"]);
    expect(tile("video-own").querySelector("video")?.getAttribute("data-mirror")).toBe("true");
    expect(tile("video-other").getAttribute("aria-label")).toBe("Aditi Rao, mic on, camera on");
    await act(async () => tile("video-own").click());
    expect(onOwnCamera).toHaveBeenCalledTimes(1);
  });

  it("shows initials instead of black when a camera is off, and says it", async () => {
    await show(video(stageOf([one("aditi", { hasVideo: false, micOff: true }), me({ hasVideo: false })])));
    expect(tracks()).toEqual([]);
    expect(tile("video-other").textContent).toContain("AR");
    expect(tile("video-other").getAttribute("aria-label")).toBe("Aditi Rao, mic off, camera off");
    expect(host.textContent).toContain("Aditi’s camera is off");
    expect(tile("video-own").getAttribute("aria-label")).toContain("camera off");
  });

  it("shows initials while the picture is not received yet, and in the background", async () => {
    const stage = stageOf([one("aditi"), me()]);
    await show(video(stage, { foreground: false }));
    expect(tracks()).toEqual([]);
    expect(tile("video-other").textContent).toContain("AR");
    await show(video(stageOf([])));
    expect(tile("video-other").textContent).toContain("AR");
  });

  it("says weak network on the name of the other person", async () => {
    await show(video(stageOf([one("aditi"), me()], { quality: new Map([["aditi", "poor" as const]]) })));
    expect(tile("video-other").textContent).toContain("Aditi, weak network");
  });

  it("shows the whole screen of a person who presents", async () => {
    await show(video(stageOf([one("aditi"), one("screen", { source: "screen_share", identity: "aditi" }), me()])));
    expect(tile("video-other").querySelector("video")?.getAttribute("data-track")).toBe("screen");
    expect(tile("video-other").querySelector("video")?.getAttribute("data-fit")).toBe("contain");
  });

  it("opens a shared screen in full, and has no such button for a camera", async () => {
    const onFullScreen = vi.fn();
    await show(video(stageOf([one("aditi"), me()]), { onFullScreen }));
    expect(host.querySelector('[data-testid="video-full"]')).toBeNull();
    await show(video(stageOf([one("aditi"), one("screen", { source: "screen_share", identity: "aditi" }), me()]), { onFullScreen }));
    await act(async () => tile("video-full").click());
    expect(onFullScreen).toHaveBeenCalledTimes(1);
  });

  it("keeps the size of the picture with and without a notice", async () => {
    const stage = video(stageOf([one("aditi"), me()]));
    const page = (notices: { id: string; icon: never; text: string }[]) => (
      <CallScreen title="Aditi Rao" video clock="4:12" onBack={() => {}} onChat={() => {}} people={2} stage={stage} notices={notices} controls={null} />
    );
    await show(page([]));
    const before = tile("video-stage");
    const look = [before.className, before.getAttribute("style"), before.parentElement?.childElementCount];
    await show(page([{ id: "a", icon: (() => null) as never, text: "Your microphone is off." }]));
    const after = tile("video-stage");
    expect(after).toBe(before);
    expect([after.className, after.getAttribute("style"), after.parentElement?.childElementCount]).toEqual(look);
    expect(host.textContent).toContain("Your microphone is off.");
  });
});

describe("Present", () => {
  const start = vi.fn(async () => {});
  const stop = vi.fn(async () => {});
  const share = (changes: object = {}) =>
    ({
      capability: { visible: true, supported: true, limitation: "" },
      connected: true,
      controller: { start, stop },
      state: { status: "idle", notice: "" },
      Picker: null,
      pickerRef: { current: null },
      pickerReady: true,
      guidance: "",
      banner: null,
      ...changes,
    }) as unknown as ScreenShare;
  const onCannotPresent = vi.fn();
  const row = (one: ScreenShare | undefined, otherPresents = false, onPresentInstead?: () => void) =>
    show(
      <CallControls
        media={{ microphoneOn: true, cameraOn: true, toggleMicrophone: async () => {}, toggleCamera: async () => {} }}
        camera
        share={one}
        otherPresents={otherPresents}
        onPresentInstead={onPresentInstead}
        onCannotPresent={onCannotPresent}
        onSound={() => {}}
        onMore={() => {}}
        onEnd={() => {}}
      />,
    );
  const present = () => host.querySelector<HTMLElement>('[data-testid="call-present"]');
  const press = () => act(async () => present()?.click());

  it("starts, waits for the permission, and stops", async () => {
    await row(share());
    expect(present()?.getAttribute("aria-label")).toBe("Present. Present your screen");
    await press();
    expect(start).toHaveBeenCalledTimes(1);
    await row(share({ state: { status: "requesting", notice: "" } }));
    expect(present()?.getAttribute("aria-busy")).toBe("true");
    await press();
    expect(start).toHaveBeenCalledTimes(1);
    await row(share({ state: { status: "sharing", notice: "" } }));
    expect(present()?.getAttribute("aria-label")).toBe("Stop. Stop presenting");
    await press();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("says why it is not possible on this phone", async () => {
    await row(share({ capability: { visible: true, supported: false, limitation: "Update the app to share your screen." } }));
    await press();
    expect(start).not.toHaveBeenCalled();
    expect(onCannotPresent).toHaveBeenCalledExactlyOnceWith("Update the app to share your screen.");
  });

  it("is not there without the right, and while somebody else presents", async () => {
    await row(share({ capability: { visible: false, supported: false, limitation: "" } }));
    expect(present()).toBeNull();
    await row(undefined);
    expect(present()).toBeNull();
    await row(share(), true);
    expect(present()).toBeNull();
    await row(share());
    expect(present()).not.toBeNull();
  });

  it("says Present instead while somebody else presents, and only asks the page", async () => {
    const instead = vi.fn();
    await row(share(), true, instead);
    expect(present()?.textContent).toContain("Present instead");
    await press();
    expect(instead).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    // I present: my own button is Stop
    await row(share({ state: { status: "sharing", notice: "" } }), true, instead);
    expect(present()?.getAttribute("aria-label")).toBe("Stop. Stop presenting");
  });
});
