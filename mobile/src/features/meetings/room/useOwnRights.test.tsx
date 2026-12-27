// @vitest-environment happy-dom
// My microphone after a host switched it off: only my own press brings it back, and only once the call allows it.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RESTORE_MS, useOwnRights } from "./useOwnRights";

const env = vi.hoisted(() => ({
  permissions: { canPublish: true, canPublishSources: [1] as number[] },
  local: { setMicrophoneEnabled: vi.fn(async (_on: boolean) => {}), setCameraEnabled: vi.fn(async (_on: boolean) => {}) },
  say: vi.fn(),
}));
vi.mock("@livekit/react-native", () => ({
  useLocalParticipant: () => ({ localParticipant: env.local }),
  useLocalParticipantPermissions: () => env.permissions,
}));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Input = Parameters<typeof useOwnRights>[0];
const run = vi.fn(async (..._args: unknown[]) => true);
const media = { microphoneOn: false, cameraOn: false, toggleMicrophone: vi.fn(async () => {}), toggleCamera: vi.fn(async () => {}) };
let root: Root;
let own: ReturnType<typeof useOwnRights>;
function Probe(input: Input) {
  const value = useOwnRights(input);
  useLayoutEffect(() => {
    own = value;
  });
  return null;
}
const draw = (me: Record<string, unknown>, sources = ["camera"]) =>
  act(async () =>
    root.render(<Probe {...({ moderation: { state: { me }, run }, publish: { sources }, media } as unknown as Input)} />),
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  env.permissions = { canPublish: true, canPublishSources: [1] };
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("turns the microphone on after my press, as soon as the call allows it", async () => {
  await draw({ audioMuted: true, canUnmute: true });
  expect(own.microphone).toBe(true);
  await act(async () => own.media.toggleMicrophone());
  expect(run).toHaveBeenCalledWith("unmute_self", "unmute_self");
  expect(env.local.setMicrophoneEnabled).not.toHaveBeenCalled();
  env.permissions = { canPublish: true, canPublishSources: [1, 2] };
  await draw({ audioMuted: false, canUnmute: true });
  expect(env.local.setMicrophoneEnabled.mock.calls).toEqual([[true]]);
  // The button stays, although the first grant had no microphone
  expect(own.microphone).toBe(true);
});

it("never turns it on later, when nobody expects it", async () => {
  await draw({ audioMuted: true, canUnmute: true });
  await act(async () => own.media.toggleMicrophone());
  vi.advanceTimersByTime(RESTORE_MS + 1);
  env.permissions = { canPublish: true, canPublishSources: [1, 2] };
  await draw({ audioMuted: false, canUnmute: true });
  expect(env.local.setMicrophoneEnabled).not.toHaveBeenCalled();
});

it("says why the microphone stays off while the host keeps it so", async () => {
  await draw({ audioMuted: true, canUnmute: false });
  await act(async () => own.media.toggleMicrophone());
  expect(run).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "The host keeps microphones off" }));
});

it("tells a listener of a large meeting to raise the hand, for the microphone and the camera", async () => {
  await draw({ audioMuted: true, canUnmute: false, videoStopped: true, listener: true });
  await act(async () => own.media.toggleMicrophone());
  await act(async () => own.media.toggleCamera());
  expect(run).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenCalledTimes(2);
  expect(env.say).toHaveBeenLastCalledWith(expect.objectContaining({ title: "You listen in this meeting" }));
});

it("brings a stopped camera back, and is an ordinary button otherwise", async () => {
  await draw({ audioMuted: false, videoStopped: true });
  await act(async () => own.media.toggleCamera());
  expect(run).toHaveBeenCalledWith("start_video_self", "start_video_self");
  expect(env.local.setCameraEnabled).toHaveBeenCalledWith(true);
  await act(async () => own.media.toggleMicrophone());
  expect(media.toggleMicrophone).toHaveBeenCalledOnce();
});

it("has no microphone button without the right", async () => {
  await draw({ audioMuted: false });
  expect(own.microphone).toBe(false);
  expect(own.camera).toBe(true);
});
