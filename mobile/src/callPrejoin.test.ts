import { expect, it, vi } from "vitest";
vi.mock("expo-audio", () => ({ requestRecordingPermissionsAsync: async () => ({ granted: true }) }));
vi.mock("expo-image-picker", () => ({ requestCameraPermissionsAsync: async () => ({ granted: true }) }));
import { nativePeerConnection, nativePrejoin, type NativePrejoinDeps } from "./callPrejoin";

function deps(overrides: Partial<NativePrejoinDeps> = {}): NativePrejoinDeps & { cameraAsked: () => number } {
  let asked = 0;
  return {
    microphone: async () => ({ granted: true }),
    camera: async () => {
      asked++;
      return { granted: true };
    },
    videoInputs: async () => 1,
    online: async () => null,
    platform: () => "android",
    cameraAsked: () => asked,
    ...overrides,
  };
}

it("asks for the camera only in video calls and only after the microphone", async () => {
  const audio = deps();
  expect(await nativePrejoin("audio", audio)).toMatchObject({ ok: true, audioOnly: false });
  expect(audio.cameraAsked()).toBe(0);
  const askable = await nativePrejoin("audio", deps({ microphone: async () => ({ granted: false, canAskAgain: true }) }));
  expect(askable).toMatchObject({ ok: false, blocking: "Microphone permission is required to join a call." });
  const denied = deps({ microphone: async () => ({ granted: false, canAskAgain: false }) });
  const result = await nativePrejoin("video", denied);
  expect(result.ok).toBe(false);
  expect(result.blocking).toMatch(/Microphone access is off for Workspace. Allow it in the device Settings/);
  expect(denied.cameraAsked()).toBe(0);
});

it("joins audio only without camera permission or camera, as on the web", async () => {
  expect(await nativePrejoin("video", deps({ camera: async () => ({ granted: false }) }))).toMatchObject({ ok: true, audioOnly: true });
  expect(await nativePrejoin("video", deps({ videoInputs: async () => 0 }))).toMatchObject({ ok: true, audioOnly: true });
  expect(await nativePrejoin("video", deps({ videoInputs: async () => null }))).toMatchObject({ ok: true, audioOnly: false });
});

it("blocks only when the device is known to be offline", async () => {
  expect((await nativePrejoin("audio", deps({ online: async () => false }))).blocking).toMatch(/offline/);
  expect((await nativePrejoin("audio", deps({ online: async () => null }))).ok).toBe(true);
});

it("uses react-native-webrtc's peer connection for the route probe when installed", () => {
  const original = (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection;
  try {
    delete (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection;
    expect(nativePeerConnection()).toBeUndefined();
    (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection = class {
      constructor(public config: unknown) {}
    };
    expect((nativePeerConnection()!({ iceServers: [] }) as unknown as { config: unknown }).config).toEqual({ iceServers: [] });
  } finally {
    (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection = original;
  }
});
