// @vitest-environment happy-dom
// T032.04: a phone call takes the microphone and gives it back, the camera rests in the background, and the listeners
// of the phone's own module do not stop each other.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeCallInterruptions } from "./NativeCallInterruptions";
import { onCallMediaEvent, resetCallMediaChannelsForTest } from "./nativeCallMedia";

const env = vi.hoisted(() => {
  const native = new Map<string, Set<(payload: any) => void>>();
  const participant = {
    isMicrophoneEnabled: true,
    isCameraEnabled: true,
    localParticipant: {
      setMicrophoneEnabled: vi.fn(async (on: boolean) => void (participant.isMicrophoneEnabled = on)),
      setCameraEnabled: vi.fn(async (on: boolean) => void (participant.isCameraEnabled = on)),
    },
  };
  const module = {
    addCalls: 0,
    capabilities: () => ({ apiLevel: 36 }),
    allowRotation: vi.fn(),
    addListener(event: string, listener: (payload: any) => void) {
      module.addCalls += 1;
      if (!native.has(event)) native.set(event, new Set());
      native.get(event)!.add(listener);
      return { remove: () => native.get(event)?.delete(listener) };
    },
  };
  return { native, participant, module, tracks: [] as unknown[] };
});
vi.mock("@livekit/react-native", () => ({
  useTracks: () => env.tracks,
  useLocalParticipant: () => env.participant,
  useRoomContext: () => ({ state: "connected" }),
}));
vi.mock("livekit-client", () => ({ Track: { Source: { Camera: "camera", ScreenShare: "screen_share" } } }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {},
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" }, NativeModules: {} }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { setMicrophoneEnabled, setCameraEnabled } = env.participant.localParticipant;
type Props = Parameters<typeof NativeCallInterruptions>[0];
let root: Root;
const show = (props: Partial<Props>) =>
  act(async () =>
    root.render(createElement(NativeCallInterruptions, { kind: "video", foreground: true, onState: () => {}, ...props })),
  );
const send = (event: string, payload: unknown = {}) => {
  for (const listener of [...(env.native.get(event) ?? [])]) listener(payload);
};
const fire = (event: string, payload?: unknown) => act(async () => send(event, payload));

beforeEach(() => {
  env.native.clear();
  resetCallMediaChannelsForTest();
  env.module.addCalls = 0;
  env.participant.isMicrophoneEnabled = true;
  env.participant.isCameraEnabled = true;
  vi.clearAllMocks();
  (globalThis as any).expo = { modules: { SchachCallMedia: env.module } };
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  delete (globalThis as any).expo;
});

it("pauses the microphone during a phone call, restores it, pauses the camera in the background and allows rotation in video calls", async () => {
  const sent: string[] = [];
  const reporter = { report: async (event: string) => void sent.push(event) } as Props["reporter"];
  const notices: string[] = [];
  const onState: Props["onState"] = ({ notice }) => void notices.push(notice);
  await show({ reporter, onState });
  expect(env.module.allowRotation).toHaveBeenLastCalledWith(true);
  await fire("onInterruption", { type: "began", cause: "phone_call" });
  expect(setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
  expect(notices.at(-1)).toBe("Your microphone is paused by a phone call. You are still in the call.");
  await fire("onInterruption", { type: "ended", shouldResume: true });
  expect(setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  expect(sent).toEqual(["media_active"]);
  await show({ reporter, foreground: false });
  expect(setCameraEnabled).toHaveBeenLastCalledWith(false);
  await show({ reporter });
  expect(setCameraEnabled).toHaveBeenLastCalledWith(true);
  await act(async () => root.render(null));
  expect(env.module.allowRotation).toHaveBeenLastCalledWith(false);
});

it("turns off a camera that comes on in the background, restores it in front, and leaves the microphone off with push to talk", async () => {
  const sent: string[] = [];
  const reporter = { report: async (event: string) => void sent.push(event) } as Props["reporter"];
  const controller: NonNullable<Props["controller"]> = { current: null };
  env.participant.isCameraEnabled = false;
  await show({ reporter, controller });
  expect(controller.current).not.toBeNull();
  await show({ reporter, controller, foreground: false });
  expect(setCameraEnabled).not.toHaveBeenCalled();
  // A camera that starts late, while the app is away
  env.participant.isCameraEnabled = true;
  await show({ reporter, controller, foreground: false });
  expect(setCameraEnabled).toHaveBeenLastCalledWith(false);
  await show({ reporter, controller });
  expect(setCameraEnabled).toHaveBeenLastCalledWith(true);
  await show({ reporter, controller, pushToTalk: true });
  await fire("onInterruption", { type: "began", cause: "system" });
  await fire("onInterruption", { type: "ended", shouldResume: true });
  expect(setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
  expect(sent).toEqual(["media_active", "media_active"]);
  await act(async () => root.render(null));
  expect(controller.current).toBeNull();
});

it("keeps one native subscription per event, so one listener leaving never stops another's source", () => {
  const seen: string[] = [];
  const offA = onCallMediaEvent("onRouteChange", () => void seen.push("a"));
  const offB = onCallMediaEvent("onRouteChange", () => void seen.push("b"));
  const offStop = onCallMediaEvent("onShareStopRequested", () => void seen.push("stop"));
  expect(env.native.get("onRouteChange")?.size).toBe(1);
  expect(env.module.addCalls).toBe(2);
  send("onRouteChange");
  expect(seen).toEqual(["a", "b"]);
  // The sound part goes away, for example with its page
  offA();
  offA();
  expect(env.native.get("onRouteChange")?.size).toBe(1);
  expect(env.native.get("onShareStopRequested")?.size).toBe(1);
  send("onShareStopRequested");
  expect(seen).toContain("stop");
  offB();
  expect(env.native.get("onRouteChange")?.size).toBe(0);
  expect(env.native.get("onShareStopRequested")?.size).toBe(1);
  offStop();
  expect(env.native.get("onShareStopRequested")?.size).toBe(0);
  // A new listener subscribes at the phone again
  const again = onCallMediaEvent("onRouteChange", () => {});
  expect(env.native.get("onRouteChange")?.size).toBe(1);
  again();
});

it("leaves the microphone off after a phone call when the person turned it off in the meantime", async () => {
  const controller: NonNullable<Props["controller"]> = { current: null };
  await show({ controller });
  await fire("onInterruption", { type: "began", cause: "phone_call" });
  await act(async () => controller.current!.userChanged("microphone"));
  setMicrophoneEnabled.mockClear();
  await fire("onInterruption", { type: "ended", shouldResume: true });
  expect(setMicrophoneEnabled).not.toHaveBeenCalledWith(true);
});
