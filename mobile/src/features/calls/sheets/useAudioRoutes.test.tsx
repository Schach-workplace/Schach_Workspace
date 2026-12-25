// @vitest-environment happy-dom
// U-CALL-12: sound outputs. A headset comes and goes, a voice call never jumps to the loudspeaker by itself, and
// the app does not fight with Telecom.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { callDevicePreferences } from "../../../../../shared/communication/callDevices";
import { useAudioRoutes, type AudioRoutes, type AudioRoutesInput } from "./useAudioRoutes";

const env = vi.hoisted(() => ({
  platform: "android",
  outputs: [] as string[],
  playing: undefined as string | undefined,
  owned: false,
  native: { owned: true, current: "earpiece", available: ["earpiece", "speaker"], muted: false },
  changed: [] as ((event: { reason?: string; port?: string }) => Promise<void>)[],
  select: vi.fn(),
  read: vi.fn(),
  picker: vi.fn(),
  hasPicker: true,
  request: vi.fn(),
}));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return env.platform;
    },
  },
}));
vi.mock("@livekit/react-native", () => ({
  AudioSession: {
    getAudioOutputs: env.read,
    selectAudioOutput: env.select,
    get showAudioRoutePicker() {
      return env.hasPicker ? env.picker : undefined;
    },
  },
}));
vi.mock("../../../calls/devices/nativeCallMedia", () => ({
  loadNativeDevicePreferences: async () => {},
  currentAudioOutput: () => env.playing,
  onCallMediaEvent: (_event: string, listener: (typeof env.changed)[number]) => {
    env.changed.push(listener);
    return () => void env.changed.splice(env.changed.indexOf(listener), 1);
  },
}));
vi.mock("../../../callsNative/activeCall", () => ({
  nativeCallOwnsAudio: () => env.owned,
  requestNativeRoute: env.request,
  routeChoices: (state: typeof env.native) =>
    state.available.map((route) => ({ route, label: route, selected: route === state.current })),
}));
vi.mock("../../../callsNative/NativeCallSession", () => ({ useNativeAudioState: () => env.native }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const onNotice = vi.fn();
let root: Root;
let routes: AudioRoutes;
let number = 0;
let input: AudioRoutesInput;
function Probe(props: AudioRoutesInput) {
  const value = useAudioRoutes(props);
  useLayoutEffect(() => {
    routes = value;
  });
  return null;
}
const show = (changes: Partial<AudioRoutesInput> = {}) => {
  input = { ...input, ...changes };
  return act(async () => root.render(<Probe {...input} />));
};
const outputsChange = (outputs: string[], event = {}) => {
  env.outputs = outputs;
  return act(async () => void (await Promise.all(env.changed.map((tell) => tell(event)))));
};
const inUse = () => routes.choices.find((choice) => choice.inUse)?.name;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(env, { platform: "android", outputs: ["speaker", "earpiece"], playing: undefined, owned: false, hasPicker: true, changed: [] });
  env.read.mockImplementation(async () => env.outputs);
  env.select.mockResolvedValue(undefined);
  env.picker.mockResolvedValue(undefined);
  env.request.mockResolvedValue(true);
  callDevicePreferences.clear();
  // The route of a call is kept as long as the app runs, so every test has its own call
  input = { callId: "call-" + ++number, kind: "audio", scope: "server|me", onNotice };
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("starts a voice call at the ear and a video call on the speaker", async () => {
  await show();
  expect(inUse()).toBe("Phone at the ear");
  expect(routes.loading).toBe(false);
  expect(routes.openPicker).toBeUndefined();
  await show({ callId: "video-" + number, kind: "video" });
  expect(inUse()).toBe("Speaker");
});

it("follows a headset in and out, and never goes to the loudspeaker by itself", async () => {
  await show();
  await outputsChange(["speaker", "earpiece", "bluetooth"]);
  expect(inUse()).toBe("Bluetooth");
  expect(onNotice).toHaveBeenLastCalledWith("Bluetooth connected. Call audio now plays through it.");
  await outputsChange(["speaker", "earpiece"]);
  expect(inUse()).toBe("Phone at the ear");
  expect(env.select).not.toHaveBeenCalledWith("speaker");
});

it("plays where the person tapped, and keeps it when the page of the call changes", async () => {
  await show();
  await act(async () => void (await routes.choose("speaker")));
  expect(inUse()).toBe("Speaker");
  expect(callDevicePreferences.get("server|me").route).toBe("speaker");
  await act(async () => root.unmount());
  root = createRoot(document.createElement("div"));
  env.select.mockClear();
  await show();
  expect(inUse()).toBe("Speaker");
  expect(env.select).not.toHaveBeenCalled();
});

it("keeps the old one when the phone refuses", async () => {
  await show();
  env.select.mockRejectedValue(new Error("SERVER"));
  let done = true;
  await act(async () => void (done = await routes.choose("speaker")));
  expect(done).toBe(false);
  expect(inUse()).toBe("Phone at the ear");
  expect(callDevicePreferences.get("server|me").route).toBeUndefined();
});

it("waits for Telecom, and does not touch the sound itself, until the phone has told its outputs", async () => {
  env.owned = true;
  const { native } = env;
  env.native = { owned: true, current: "", available: [], muted: false };
  await show();
  expect(routes).toMatchObject({ loading: true, choices: [] });
  expect(env.read).not.toHaveBeenCalled();
  expect(env.select).not.toHaveBeenCalled();
  env.native = native;
  await show();
  expect(inUse()).toBe("Phone at the ear");
  expect(routes.loading).toBe(false);
});

it("leaves the sound to Telecom when Telecom runs the call", async () => {
  env.owned = true;
  await show();
  expect(routes.choices.map(({ name, inUse: on }) => [name, on])).toEqual([["Phone at the ear", true], ["Speaker", false]]);
  await act(async () => void (await routes.choose("speaker")));
  expect(env.request).toHaveBeenCalledExactlyOnceWith("speaker");
  expect(env.read).not.toHaveBeenCalled();
  expect(env.select).not.toHaveBeenCalled();
  expect(env.changed).toHaveLength(0);
});

it("has the system list on an iPhone, and shows what iOS chose without choosing again", async () => {
  Object.assign(env, { platform: "ios", outputs: ["default", "force_speaker"] });
  await show();
  expect(inUse()).toBe("Phone or headset");
  expect(routes.choices.map(({ name }) => name)).toEqual(["Phone or headset", "Speaker"]);
  await act(async () => void (await routes.choose("force_speaker")));
  env.select.mockClear();
  env.playing = "bluetooth";
  await outputsChange(env.outputs, { reason: "connected", port: "bluetooth" });
  expect(inUse()).toBe("Phone or headset");
  expect(env.select).not.toHaveBeenCalled();
  expect(await routes.openPicker!()).toBe(true);
  expect(env.picker).toHaveBeenCalledOnce();
});

it("on an iPhone keeps a headset in use, before the last choice, and follows iOS to the speaker and back", async () => {
  Object.assign(env, { platform: "ios", outputs: ["default", "force_speaker"], playing: "bluetooth" });
  callDevicePreferences.set("server|me", { route: "force_speaker" });
  await show({ kind: "video" });
  expect(env.select).toHaveBeenLastCalledWith("default");
  expect(inUse()).toBe("Phone or headset");
  env.select.mockClear();
  env.playing = "speaker";
  await outputsChange(env.outputs, { reason: "disconnected", port: "bluetooth" });
  expect(inUse()).toBe("Speaker");
  env.playing = "headset";
  await outputsChange(env.outputs, { reason: "connected", port: "headset" });
  expect(inUse()).toBe("Phone or headset");
  expect(env.select).not.toHaveBeenCalled();
});

it("on an iPhone says so when the system list is missing or does not open", async () => {
  Object.assign(env, { platform: "ios", outputs: ["default", "force_speaker"], hasPicker: false });
  await show();
  expect(await routes.openPicker!()).toBe(false);
  env.hasPicker = true;
  env.picker.mockRejectedValue(new Error("unavailable"));
  expect(await routes.openPicker!()).toBe(false);
});
