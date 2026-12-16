// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  const native = new Map<string, Set<(payload: any) => void>>();
  return {
    platform: "android",
    tracks: [] as any[],
    remoteParticipants: [] as any[],
    outputs: ["speaker", "earpiece"] as string[],
    selectAudioOutput: vi.fn(async (_route: string) => {}),
    showAudioRoutePicker: vi.fn(async () => {}),
    pickerShow: vi.fn(async (_tag: unknown) => {}),
    participant: {
      isMicrophoneEnabled: true,
      isCameraEnabled: true,
      localParticipant: {
        setMicrophoneEnabled: vi.fn(async (on: boolean) => {
          env.participant.isMicrophoneEnabled = on;
        }),
        setCameraEnabled: vi.fn(async (on: boolean) => {
          env.participant.isCameraEnabled = on;
        }),
        setScreenShareEnabled: vi.fn(async (_on: boolean, _capture?: unknown, _publish?: unknown) => {}),
      },
    },
    room: {
      state: "connected",
      on(event: string, fn: (...args: any[]) => void) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
      },
      off(event: string, fn: (...args: any[]) => void) {
        listeners.get(event)?.delete(fn);
      },
      emit(event: string, ...args: any[]) {
        for (const fn of [...(listeners.get(event) ?? [])]) fn(...args);
      },
      clear: () => listeners.clear(),
    },
    native,
    module: {
      caps: { platform: "android", screenShare: true } as Record<string, unknown>,
      capabilities: () => env.module.caps,
      showShareNotice: vi.fn(),
      hideShareNotice: vi.fn(),
      allowRotation: vi.fn(),
      addListener(event: string, fn: (payload: any) => void) {
        if (!native.has(event)) native.set(event, new Set());
        native.get(event)!.add(fn);
        return { remove: () => native.get(event)?.delete(fn) };
      },
    },
    fire(event: string, payload: unknown = {}) {
      for (const fn of [...(native.get(event) ?? [])]) fn(payload);
    },
  };
});

vi.mock("@livekit/react-native", () => ({
  AudioSession: {
    getAudioOutputs: async () => env.outputs,
    selectAudioOutput: env.selectAudioOutput,
    showAudioRoutePicker: env.showAudioRoutePicker,
  },
  VideoTrack: ({ trackRef, zOrder, objectFit }: any) =>
    createElement("div", { "data-track": trackRef.publication.trackSid, "data-z-order": zOrder, "data-fit": objectFit }),
  isTrackReference: () => true,
  useTracks: () => env.tracks,
  useRemoteParticipants: () => env.remoteParticipants,
  useLocalParticipant: () => env.participant,
  useRoomContext: () => env.room,
}));
vi.mock("@livekit/react-native-webrtc", () => ({
  ScreenCapturePickerView: () => createElement("div", { "data-picker": "1" }),
}));
vi.mock("livekit-client", () => ({
  Track: { Source: { Camera: "camera", ScreenShare: "screen_share" } },
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return env.platform;
    },
  },
  NativeModules: { ScreenCapturePickerViewManager: { show: env.pickerShow } },
  findNodeHandle: () => 7,
  StyleSheet: { create: (style: unknown) => style, absoluteFill: {} },
  Image: () => null,
  Modal: ({ children }: any) => createElement("section", {}, children),
  ScrollView: ({ children }: any) => createElement("div", {}, children),
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 1, scale: 1 }),
  Pressable: ({ children, onPress, accessibilityLabel, accessibilityState, disabled }: any) =>
    createElement(
      "button",
      { onClick: onPress, disabled, "aria-label": accessibilityLabel, "aria-pressed": accessibilityState?.selected },
      typeof children === "function" ? children({ pressed: false }) : children,
    ),
  View: ({ children, accessibilityLabel }: any) => createElement("div", { "aria-label": accessibilityLabel }, children),
  Text: ({ children }: any) => createElement("span", {}, children),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock("../../ConnectUI", () => ({
  Action: ({ title, onPress, disabled }: any) => createElement("button", { onClick: onPress, disabled }, title),
}));

import { NativeShareControl } from "./NativeShareControl";
import { NativeAudioRoutes } from "./NativeAudioRoutes";
import { NativeCallInterruptions } from "./NativeCallInterruptions";
import { NativeCallStage } from "./NativeCallStage";
import { resetNativeDevicePreferencesForTest } from "./nativeCallMedia";
import { callDevicePreferences } from "../../../../shared/communication/callDevices";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  env.platform = "android";
  env.tracks = [];
  env.remoteParticipants = [];
  env.outputs = ["speaker", "earpiece"];
  env.module.caps = { platform: "android", screenShare: true };
  env.native.clear();
  env.room.clear();
  env.participant.isMicrophoneEnabled = true;
  env.participant.isCameraEnabled = true;
  for (const fn of [
    env.selectAudioOutput,
    env.showAudioRoutePicker,
    env.pickerShow,
    env.module.showShareNotice,
    env.module.hideShareNotice,
    env.module.allowRotation,
    env.participant.localParticipant.setMicrophoneEnabled,
    env.participant.localParticipant.setCameraEnabled,
    env.participant.localParticipant.setScreenShareEnabled,
  ])
    fn.mockClear();
  (globalThis as any).expo = { modules: { SchachCallMedia: env.module } };
  callDevicePreferences.clear();
  resetNativeDevicePreferencesForTest();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete (globalThis as any).expo;
});

async function render(element: ReturnType<typeof createElement>) {
  await act(async () => root.render(element));
}
function button(name: string) {
  const found = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === name || b.getAttribute("aria-label") === name,
  );
  if (!found) throw Error(`Missing button ${name}: ${container.textContent}`);
  return found as HTMLButtonElement;
}
async function press(name: string) {
  await act(async () => button(name).click());
}
const flush = () => act(async () => {});

it("publishes the iOS screen only after the broadcast extension starts, and recovers when it stops", async () => {
  env.platform = "ios";
  env.module.caps = { platform: "ios", screenShare: true };
  const share = env.participant.localParticipant.setScreenShareEnabled;
  await render(createElement(NativeShareControl, { kind: "video", connected: true }));
  await flush();
  expect(container.querySelector("[data-picker]")).not.toBeNull();
  // Picker dismissed: nothing published.
  await press("Share screen");
  expect(env.pickerShow).toHaveBeenCalledWith(7);
  expect(share).not.toHaveBeenCalled();
  await act(async () => env.fire("onBroadcast", { state: "stopped" }));
  expect(share).not.toHaveBeenCalled();
  expect(container.textContent).toContain("permission was not given");
  // Chosen: published after "started".
  await press("Share screen");
  await act(async () => env.fire("onBroadcast", { state: "started" }));
  expect(share).toHaveBeenCalledWith(true, expect.objectContaining({ audio: false }), expect.anything());
  expect(container.textContent).toContain("You are sharing your phone screen");
  // Stopped from Control Center or the red status pill.
  await act(async () => env.fire("onBroadcast", { state: "stopped" }));
  expect(share).toHaveBeenLastCalledWith(false);
  expect(container.textContent).toContain("Screen sharing stopped.");
  expect(container.textContent).not.toContain("You are sharing");
});

it("explains a build without the extension and hides sharing the grant does not allow", async () => {
  env.platform = "ios";
  env.module.caps = { platform: "ios", screenShare: false };
  await render(createElement(NativeShareControl, { kind: "video", connected: true }));
  expect(button("Share screen").disabled).toBe(true);
  expect(container.textContent).toContain("needs the current Workspace app");
  await render(createElement(NativeShareControl, { kind: "video", connected: true, publish: { sources: ["microphone", "camera"] } }));
  expect(container.textContent).toBe("");
  // Android builds before T032 have no module but had the projection service.
  await act(async () => root.unmount());
  root = createRoot(container);
  delete (globalThis as any).expo;
  env.platform = "android";
  await render(createElement(NativeShareControl, { kind: "video", connected: true, publish: { sources: ["screen_share"] } }));
  expect(button("Share screen").disabled).toBe(false);
});

it("shows the Android stop notice while sharing and stops from it", async () => {
  const share = env.participant.localParticipant.setScreenShareEnabled;
  await render(createElement(NativeShareControl, { kind: "video", connected: true }));
  await press("Share screen");
  expect(env.module.showShareNotice).toHaveBeenCalledWith("You are sharing your screen in a Workspace call");
  await act(async () => env.fire("onShareStopRequested"));
  expect(share).toHaveBeenLastCalledWith(false);
  expect(env.module.hideShareNotice).toHaveBeenCalled();
  // The system ended the projection (track unpublished).
  await press("Share screen");
  await act(async () => env.room.emit("localTrackUnpublished", { source: "screen_share" }));
  expect(container.textContent).toContain("Screen sharing stopped.");
  // Leaving the call ends a running share.
  await press("Share screen");
  share.mockClear();
  await act(async () => root.unmount());
  root = createRoot(container);
  await flush();
  expect(share).toHaveBeenCalledWith(false);
});

it("starts on a Bluetooth headset, falls back to the earpiece when it disconnects and remembers a manual choice", async () => {
  env.outputs = ["speaker", "earpiece", "bluetooth"];
  const notices: string[] = [];
  await render(createElement(NativeAudioRoutes, { callId: "c1", kind: "audio", scope: "s|u1", onNotice: (t: string) => notices.push(t) }));
  await flush();
  expect(env.selectAudioOutput).toHaveBeenLastCalledWith("bluetooth");
  env.outputs = ["speaker", "earpiece"];
  await act(async () => env.fire("onRouteChange", { reason: "disconnected", port: "bluetooth" }));
  await flush();
  expect(env.selectAudioOutput).toHaveBeenLastCalledWith("earpiece");
  expect(notices).toContain("Bluetooth disconnected. Call audio now plays through the phone.");
  env.outputs = ["speaker", "earpiece", "bluetooth"];
  await act(async () => env.fire("onRouteChange", { reason: "connected", port: "bluetooth" }));
  await flush();
  expect(env.selectAudioOutput).toHaveBeenLastCalledWith("bluetooth");
  await press("Use speaker");
  await flush();
  expect(env.selectAudioOutput).toHaveBeenLastCalledWith("speaker");
  expect(callDevicePreferences.get("s|u1").route).toBe("speaker");
  // Back from the background: the controls remount and keep the choice.
  await act(async () => root.unmount());
  root = createRoot(container);
  env.selectAudioOutput.mockClear();
  await render(createElement(NativeAudioRoutes, { callId: "c1", kind: "audio", scope: "s|u1", onNotice: () => {} }));
  await flush();
  expect(env.selectAudioOutput).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Audio: Speaker");
});

it("offers the iOS route picker and explains headset changes", async () => {
  env.platform = "ios";
  env.outputs = ["default", "force_speaker"];
  const notices: string[] = [];
  await render(createElement(NativeAudioRoutes, { callId: "c2", kind: "video", scope: "", onNotice: (t: string) => notices.push(t) }));
  await flush();
  expect(env.selectAudioOutput).toHaveBeenLastCalledWith("force_speaker");
  await press("Choose audio output");
  expect(env.showAudioRoutePicker).toHaveBeenCalled();
  await act(async () => env.fire("onRouteChange", { reason: "connected", port: "bluetooth" }));
  expect(notices).toEqual(["Bluetooth connected. Call audio now plays through it."]);
});

it("pauses the microphone during a phone call, restores it, pauses the camera in the background and allows rotation in video calls", async () => {
  const sent: string[] = [];
  const reporter = { closed: false, stop() {}, report: async (event: string) => void sent.push(event) } as any;
  const states: any[] = [];
  await render(
    createElement(NativeCallInterruptions, { kind: "video", foreground: true, reporter, onState: (s: any) => states.push(s) }),
  );
  expect(env.module.allowRotation).toHaveBeenLastCalledWith(true);
  await act(async () => env.fire("onInterruption", { type: "began", cause: "phone_call" }));
  expect(env.participant.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
  expect(states.at(-1).notice).toBe("Your microphone is paused by a phone call. You are still in the call.");
  await act(async () => env.fire("onInterruption", { type: "ended", shouldResume: true }));
  expect(env.participant.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
  expect(sent).toEqual(["media_active"]);
  await render(createElement(NativeCallInterruptions, { kind: "video", foreground: false, reporter, onState: () => {} }));
  expect(env.participant.localParticipant.setCameraEnabled).toHaveBeenLastCalledWith(false);
  await render(createElement(NativeCallInterruptions, { kind: "video", foreground: true, reporter, onState: () => {} }));
  expect(env.participant.localParticipant.setCameraEnabled).toHaveBeenLastCalledWith(true);
  await act(async () => root.unmount());
  root = createRoot(container);
  expect(env.module.allowRotation).toHaveBeenLastCalledWith(false);
});

it("pins a tile, recovers when a pinned share stops and switches to the gallery", async () => {
  const t = (sid: string, identity: string, source: string, isLocal = false) => ({
    source,
    participant: { identity, isLocal },
    publication: { trackSid: sid, track: {} },
  });
  env.remoteParticipants = [{ identity: "ann" }];
  env.tracks = [t("me-cam", "me", "camera", true), t("ann-cam", "ann", "camera"), t("ann-screen", "ann", "screen_share")];
  await render(createElement(NativeCallStage, { facing: "user" }));
  expect(container.querySelector('[data-track="ann-screen"]')?.getAttribute("data-fit")).toBe("contain");
  await press("Pin ann's screen");
  expect(button("Unpin ann's screen").getAttribute("aria-pressed")).toBe("true");
  env.tracks = env.tracks.slice(0, 2);
  await render(createElement(NativeCallStage, { facing: "user" }));
  await flush();
  expect(container.querySelector('[data-track="ann-cam"]')?.getAttribute("data-z-order")).toBeNull();
  expect(container.textContent).toContain("The pinned video ended.");
  await press("Gallery view");
  expect(container.querySelectorAll("[data-track]").length).toBe(2);
});
