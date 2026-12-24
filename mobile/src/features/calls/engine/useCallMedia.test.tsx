// @vitest-environment happy-dom
// U-CALL-05: the chosen camera is remembered, and push to talk closes the microphone in the background.
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { callDevicePreferences } from "../../../../../shared/communication/callDevices";
import { useCallMedia } from "./useCallMedia";

const env = vi.hoisted(() => ({
  setError: vi.fn(),
  appState: new Set<(state: string) => void>(),
  setMicrophone: vi.fn(async (_on: boolean) => {}),
  setCamera: vi.fn(async (_on: boolean, _options?: object) => {}),
  restart: vi.fn(async (_options: object) => {}),
  me: { isMicrophoneEnabled: true, isCameraEnabled: true, lastMicrophoneError: undefined as Error | undefined, lastCameraError: undefined as Error | undefined },
}));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_type: string, listener: (state: string) => void) => {
      env.appState.add(listener);
      return { remove: () => env.appState.delete(listener) };
    },
  },
}));
vi.mock("livekit-client", () => ({ Track: { Source: { Camera: "camera" } } }));
vi.mock("@livekit/react-native", () => {
  // One participant for the whole call, as LiveKit gives it.
  const localParticipant = {
    setMicrophoneEnabled: env.setMicrophone,
    setCameraEnabled: env.setCamera,
    getTrackPublication: () => ({ videoTrack: { restartTrack: env.restart } }),
  };
  return { useLocalParticipant: () => ({ ...env.me, localParticipant }) };
});
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => ({ setError: env.setError }) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Options = Parameters<typeof useCallMedia>[0];
let root: ReturnType<typeof createRoot>;
let media: ReturnType<typeof useCallMedia>;
let options: Options;
function Probe(props: Options) {
  const value = useCallMedia(props);
  useLayoutEffect(() => {
    media = value;
  });
  return null;
}
const render = (changes: Partial<Options> = {}) => {
  options = { ...options, ...changes };
  return act(async () => root.render(<Probe {...options} />));
};

beforeEach(() => {
  vi.clearAllMocks();
  env.appState.clear();
  env.me = { isMicrophoneEnabled: true, isCameraEnabled: true, lastMicrophoneError: undefined, lastCameraError: undefined };
  options = {
    video: true,
    facing: "user",
    setFacing: vi.fn(),
    deviceScope: "server|me",
    userChanged: vi.fn(),
    pushToTalk: false,
    setPushToTalkOn: vi.fn(),
  };
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("turns the microphone and the camera on and off, and says that the person did it", async () => {
  await render();
  expect(media).toMatchObject({ microphoneOn: true, cameraOn: true, changing: false, problem: "", talk: null });
  await act(async () => media.toggleMicrophone());
  expect(env.setMicrophone).toHaveBeenCalledExactlyOnceWith(false);
  env.me.isCameraEnabled = false;
  await render({ facing: "environment" });
  await act(async () => media.toggleCamera());
  expect(env.setCamera).toHaveBeenCalledExactlyOnceWith(true, { facingMode: "environment" });
  expect(vi.mocked(options.userChanged).mock.calls).toEqual([["microphone"], ["camera"]]);
});

it("remembers the chosen camera for the next call", async () => {
  await render();
  await act(async () => media.switchCamera());
  expect(env.restart).toHaveBeenCalledExactlyOnceWith({ facingMode: "environment" });
  expect(options.setFacing).toHaveBeenCalledExactlyOnceWith("environment");
  expect(callDevicePreferences.get("server|me").facing).toBe("environment");
});

it("keeps the camera it has when the change fails, and does not change a camera that is off", async () => {
  callDevicePreferences.set("server|me", { facing: "user" });
  env.restart.mockRejectedValueOnce(new Error("Camera busy"));
  await render();
  await act(async () => media.switchCamera());
  expect(media.problem).toBe("Could not switch cameras: Camera busy");
  expect(env.setError).toHaveBeenCalledWith("Could not switch cameras: Camera busy");
  expect(options.setFacing).not.toHaveBeenCalled();
  expect(callDevicePreferences.get("server|me").facing).toBe("user");
  env.me.isCameraEnabled = false;
  await render();
  expect(media.canSwitchCamera).toBe(false);
  await act(async () => media.switchCamera());
  expect(env.restart).toHaveBeenCalledTimes(1);
  env.me.isCameraEnabled = true;
  await render({ video: false });
  expect(media.canSwitchCamera).toBe(false);
});

it("tells what the phone said about the microphone or the camera", async () => {
  env.setMicrophone.mockRejectedValueOnce(new Error("No access"));
  await render();
  await act(async () => media.toggleMicrophone());
  expect(media.problem).toBe("Could not change the microphone: No access");
  expect(media.changing).toBe(false);
  await act(async () => media.toggleMicrophone());
  expect(media.problem).toBe("");
  env.me.lastCameraError = new Error("In use");
  await render();
  expect(media.problem).toBe("Camera: In use");
});

it("closes the microphone when the app goes to the background while the person talks", async () => {
  await render({ pushToTalk: true });
  expect(media.talk).not.toBeNull();
  expect(media.talkOn).toBe(false);
  await act(async () => void (await media.talk?.setEnabled(true)));
  expect(media.talkOn).toBe(true);
  expect(options.setPushToTalkOn).toHaveBeenLastCalledWith(true);
  await act(async () => void (await media.talk?.press()));
  expect(env.setMicrophone).toHaveBeenLastCalledWith(true);
  await act(async () => env.appState.forEach((listener) => listener("background")));
  expect(env.setMicrophone).toHaveBeenLastCalledWith(false);
  expect(media.talk?.talking).toBe(false);
  await act(async () => root.unmount());
  expect(options.setPushToTalkOn).toHaveBeenLastCalledWith(false);
  root = createRoot(document.createElement("div"));
});
