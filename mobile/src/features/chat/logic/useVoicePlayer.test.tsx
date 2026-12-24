// @vitest-environment happy-dom
// M7-T06: a voice note plays, stops for a call, and starts again from the start when it is finished.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { holdCallAudio, releaseCallAudio } from "../../../callAudio";
import { useVoicePlayer } from "./useVoicePlayer";

const env = vi.hoisted(() => ({
  player: { play: vi.fn(), pause: vi.fn(), seekTo: vi.fn(async () => {}) },
  status: {} as Record<string, unknown>,
  source: undefined as unknown,
  setMode: vi.fn(async () => {}),
}));
vi.mock("expo-audio", () => ({
  setAudioModeAsync: env.setMode,
  useAudioPlayer: (source: unknown) => {
    env.source = source;
    return env.player;
  },
  useAudioPlayerStatus: () => env.status,
}));

let root: Root;
let now: ReturnType<typeof useVoicePlayer>;
function Note() {
  const value = useVoicePlayer({ uri: "https://fixture.test/note", token: "key", decodedLength: 12 });
  useLayoutEffect(() => {
    now = value;
  });
  return null;
}
const show = () => act(async () => root.render(<Note />));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.setMode.mockImplementation(async () => {});
  env.status = { duration: 0, currentTime: 0, playing: false, isLoaded: false, didJustFinish: false };
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("starts at once, with the access of this person and the length known before", async () => {
  await show();
  expect(env.source).toEqual({ uri: "https://fixture.test/note", headers: { Authorization: "Bearer key" } });
  expect(env.player.play).toHaveBeenCalledTimes(1);
  expect(now).toMatchObject({ length: 12, loading: true, failed: false, seek: undefined });
});

it("pauses, goes on, and plays a finished note from the start", async () => {
  env.status = { duration: 20, currentTime: 5, playing: true, isLoaded: true, didJustFinish: false };
  await show();
  now.toggle();
  expect(env.player.pause).toHaveBeenCalledTimes(1);
  env.status = { ...env.status, playing: false };
  await show();
  now.toggle();
  expect(env.player.play).toHaveBeenCalledTimes(2);
  now.seek?.(8);
  expect(env.player.seekTo).toHaveBeenLastCalledWith(8);
  env.status = { ...env.status, currentTime: 20, didJustFinish: true };
  await show();
  await act(async () => now.toggle());
  expect(env.player.seekTo).toHaveBeenLastCalledWith(0);
  expect(env.player.play).toHaveBeenCalledTimes(3);
});

it("says when the sound cannot start", async () => {
  env.setMode.mockRejectedValueOnce(new Error("busy"));
  await show();
  expect(env.player.play).not.toHaveBeenCalled();
  expect(now.failed).toBe(true);
});

it("stops before a call takes the sound", async () => {
  await show();
  await act(async () => holdCallAudio());
  expect(env.player.pause).toHaveBeenCalledTimes(1);
  await act(async () => releaseCallAudio(Promise.resolve()));
});
