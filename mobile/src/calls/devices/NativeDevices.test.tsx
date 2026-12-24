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
      output: undefined as string | undefined,
      currentAudioOutput: () => env.module.output as string,
      addCalls: 0,
      addListener(event: string, fn: (payload: any) => void) {
        env.module.addCalls += 1;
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

import { NativeShareControl, NativeShareSession } from "./NativeShareControl";
import { NativeAudioRoutes } from "./NativeAudioRoutes";
import { NativeCallInterruptions } from "./NativeCallInterruptions";
import { NativeCallStage } from "./NativeCallStage";
import { onCallMediaEvent, resetCallMediaChannelsForTest, resetNativeDevicePreferencesForTest } from "./nativeCallMedia";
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
  resetCallMediaChannelsForTest();
  env.module.output = undefined;
  env.module.addCalls = 0;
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
  expect(container.textContent).toContain("return to this call and tap Stop sharing");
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

it("keeps one native subscription per event, so one listener leaving never stops another's source", async () => {
  const seen: string[] = [];
  const offA = onCallMediaEvent("onRouteChange", () => seen.push("a"));
  const offB = onCallMediaEvent("onRouteChange", () => seen.push("b"));
  const offStop = onCallMediaEvent("onShareStopRequested", () => seen.push("stop"));
  expect(env.native.get("onRouteChange")?.size).toBe(1);
  expect(env.module.addCalls).toBe(2);
  env.fire("onRouteChange");
  expect(seen).toEqual(["a", "b"]);
  // The route listener of the call controls goes (the app went to the background).
  offA();
  offA();
  expect(env.native.get("onRouteChange")?.size).toBe(1);
  expect(env.native.get("onShareStopRequested")?.size).toBe(1);
  env.fire("onShareStopRequested");
  expect(seen).toContain("stop");
  offB();
  expect(env.native.get("onRouteChange")?.size).toBe(0);
  expect(env.native.get("onShareStopRequested")?.size).toBe(1);
  offStop();
  expect(env.native.get("onShareStopRequested")?.size).toBe(0);
  // A new listener subscribes natively again.
  const again = onCallMediaEvent("onRouteChange", () => {});
  expect(env.native.get("onRouteChange")?.size).toBe(1);
  again();
});

it("keeps an iOS headset, Bluetooth or AirPlay output and shows the output iOS chose after a change", async () => {
  env.platform = "ios";
  env.outputs = ["default", "force_speaker"];
  env.module.output = "bluetooth";
  // A remembered speaker does not override a headset in use either.
  callDevicePreferences.set("s|u2", { route: "force_speaker" });
  await render(createElement(NativeAudioRoutes, { callId: "c3", kind: "video", scope: "s|u2", onNotice: () => {} }));
  for (let i = 0; i < 100 && !env.selectAudioOutput.mock.calls.length; i++) await act(() => new Promise((r) => setTimeout(r, 10)));
  expect(env.selectAudioOutput).toHaveBeenLastCalledWith("default");
  expect(button("Use speaker")).toBeTruthy();
  // The headset is removed and iOS plays through the speaker: the button follows.
  env.selectAudioOutput.mockClear();
  env.module.output = "speaker";
  await act(async () => env.fire("onRouteChange", { reason: "disconnected", port: "bluetooth" }));
  expect(button("Turn speaker off")).toBeTruthy();
  expect(container.textContent).toContain("Audio: Speaker");
  // A headset connects while the speaker was forced: iOS moves to the headset.
  env.module.output = "headset";
  await act(async () => env.fire("onRouteChange", { reason: "connected", port: "headset" }));
  expect(button("Use speaker")).toBeTruthy();
  expect(container.textContent).toContain("Audio: Phone or headset");
  expect(env.selectAudioOutput).not.toHaveBeenCalled();
  // Hidden in the background, still following changes.
  await render(createElement(NativeAudioRoutes, { callId: "c3", kind: "video", scope: "s|u2", onNotice: () => {}, visible: false }));
  expect(container.textContent).toBe("");
  env.module.output = "speaker";
  await act(async () => env.fire("onRouteChange", { reason: "disconnected", port: "headset" }));
  await render(createElement(NativeAudioRoutes, { callId: "c3", kind: "video", scope: "s|u2", onNotice: () => {}, visible: true }));
  expect(button("Turn speaker off")).toBeTruthy();
});

it("turns off a camera that comes on in the background, restores it in the foreground and passes the injected reporter and push to talk", async () => {
  const sent: string[] = [];
  const reporter = { report: async (event: string) => void sent.push(event) };
  const controller = { current: null as any };
  env.participant.isCameraEnabled = false;
  const props = { kind: "video", reporter, controller, onState: () => {} };
  await render(createElement(NativeCallInterruptions, { ...props, foreground: true }));
  expect(controller.current).not.toBeNull();
  await render(createElement(NativeCallInterruptions, { ...props, foreground: false }));
  expect(env.participant.localParticipant.setCameraEnabled).not.toHaveBeenCalled();
  // A delayed camera start while in the background.
  env.participant.isCameraEnabled = true;
  await render(createElement(NativeCallInterruptions, { ...props, foreground: false }));
  expect(env.participant.localParticipant.setCameraEnabled).toHaveBeenLastCalledWith(false);
  await render(createElement(NativeCallInterruptions, { ...props, foreground: true }));
  expect(env.participant.localParticipant.setCameraEnabled).toHaveBeenLastCalledWith(true);
  // Push to talk: an interruption ends with the microphone off.
  await render(createElement(NativeCallInterruptions, { ...props, foreground: true, pushToTalk: true }));
  await act(async () => env.fire("onInterruption", { type: "began", cause: "system" }));
  await act(async () => env.fire("onInterruption", { type: "ended", shouldResume: true }));
  expect(env.participant.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
  expect(sent).toEqual(["media_active", "media_active"]);
  await act(async () => root.unmount());
  root = createRoot(container);
  expect(controller.current).toBeNull();
});

it("clears the iOS broadcast wait when the call screen goes away", async () => {
  vi.useFakeTimers();
  try {
    env.platform = "ios";
    env.module.caps = { platform: "ios", screenShare: true };
    const share = env.participant.localParticipant.setScreenShareEnabled;
    await render(createElement(NativeShareControl, { kind: "video", connected: true }));
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    await press("Share screen");
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => root.unmount());
    root = createRoot(container);
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => env.fire("onBroadcast", { state: "started" }));
    expect(share).not.toHaveBeenCalledWith(true, expect.anything(), expect.anything());
  } finally {
    vi.useRealTimers();
  }
});

it("uses renewed session permissions and revokes an active share", async () => {
  const tree = (sources:string[]) => <NativeShareSession kind="video" connected publish={{sources}}>
    <NativeShareControl kind="video" connected publish={{sources}} />
  </NativeShareSession>;
  await render(tree(["camera"]));
  expect(container.textContent).not.toContain("Share screen");
  await render(tree(["screen_share"]));
  await press("Share screen");
  await render(tree(["camera"]));
  expect(container.textContent).not.toContain("Share screen");
  expect(env.participant.localParticipant.setScreenShareEnabled).toHaveBeenLastCalledWith(false);
});

it("disables sharing immediately if the iOS picker bridge is unavailable", async () => {
  env.platform = "ios";
  env.module.caps = {platform:"ios",screenShare:true};
  const {NativeModules} = await import("react-native");
  const manager = NativeModules.ScreenCapturePickerViewManager;
  try {
    NativeModules.ScreenCapturePickerViewManager = undefined;
    await render(createElement(NativeShareControl,{kind:"video",connected:true}));
    expect(button("Share screen").disabled).toBe(true);
    expect(container.textContent).toContain("broadcast is unavailable");
    expect(env.pickerShow).not.toHaveBeenCalled();
  } finally {NativeModules.ScreenCapturePickerViewManager = manager;}
});

it("points to Control Center on missing and rejected iOS audio pickers", async () => {
  env.platform="ios"; env.outputs=["default","force_speaker"];
  const session = (await import("@livekit/react-native")).AudioSession as { showAudioRoutePicker?: () => Promise<void> };
  const saved = session.showAudioRoutePicker;
  const notices:string[]=[];
  try {
    session.showAudioRoutePicker=undefined;
    await render(createElement(NativeAudioRoutes,{callId:"c",kind:"video",scope:"",onNotice:(s:string)=>notices.push(s)}));
    await press("Choose audio output");
    session.showAudioRoutePicker=async()=>{throw Error("unavailable")};
    await press("Choose audio output");
    expect(notices.filter(n=>n.includes("Control Center"))).toHaveLength(2);
  } finally {session.showAudioRoutePicker=saved;}
});

it("explains a broadcast timeout separately from permission denial", async () => {
  vi.useFakeTimers();
  try {
    env.platform = "ios";
    env.module.caps = { platform: "ios", screenShare: true };
    await render(createElement(NativeShareControl, { kind: "video", connected: true }));
    await act(async () => { await vi.dynamicImportSettled(); });
    await press("Share screen");
    await act(async () => { await vi.advanceTimersByTimeAsync(60_001); });
    expect(container.textContent).toContain("did not start in time");
    expect(button("Share screen")?.disabled).toBe(false);
    expect(env.participant.localParticipant.setScreenShareEnabled).not.toHaveBeenCalledWith(true, expect.anything(), expect.anything());
  } finally {
    vi.useRealTimers();
  }
});
