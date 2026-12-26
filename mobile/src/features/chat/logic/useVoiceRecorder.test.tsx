// @vitest-environment happy-dom
// U-CHAT-06: a voice note is one file, also with pauses, and a call never loses it.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CALL_AUDIO_PLAY, CALL_AUDIO_RECORD, holdCallAudio, releaseCallAudio } from "../../../callAudio";
import { useVoiceRecorder } from "./useVoiceRecorder";

const env = vi.hoisted(() => {
  const log: string[] = [];
  const state = { recording: false, playing: false, granted: true };
  const recorder = {
    get isRecording() {
      return state.recording;
    },
    uri: "file:///note.m4a",
    prepareToRecordAsync: async () => void log.push("prepare"),
    record: () => {
      state.recording = true;
      log.push("record");
    },
    // Like the phone: a paused recorder says that it does not record.
    pause: () => {
      state.recording = false;
      log.push("pause");
    },
    stop: async () => {
      state.recording = false;
      log.push("stop");
    },
  };
  return {
    log,
    state,
    recorderWith: vi.fn((_options: unknown) => recorder),
    player: {
      currentTime: 0,
      duration: 4,
      seekTo: async (seconds: number) => void log.push(`seek ${seconds}`),
      get playing() {
        return state.playing;
      },
      play: () => {
        state.playing = true;
        log.push("play");
      },
      pause: () => {
        state.playing = false;
        log.push("quiet");
      },
    },
  };
});
const app = vi.hoisted(() => ({ tell: (_state: string) => {} }));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_type: string, listener: (state: string) => void) => {
      app.tell = listener;
      return { remove: () => {} };
    },
  },
}));
vi.mock("expo-audio", () => ({
  AudioModule: { requestRecordingPermissionsAsync: async () => ({ granted: env.state.granted }) },
  RecordingPresets: { HIGH_QUALITY: {} },
  setAudioModeAsync: async () => {},
  useAudioRecorder: (options: unknown) => env.recorderWith(options),
  useAudioPlayer: () => env.player,
}));
vi.mock("expo-file-system", () => ({
  File: class {
    exists = true;
    constructor(public uri: string) {}
    delete() {
      env.log.push("delete");
    }
  },
}));
vi.mock("../../../client", () => ({ client: { generation: 1 } }));

let state: ReturnType<typeof useVoiceRecorder>;
let root: Root;
const admit = vi.fn<() => Promise<boolean>>();
const onRecorded = vi.fn();
const onProblem = vi.fn();
function Probe() {
  const recorder = useVoiceRecorder({ previewUri: null, admit, onRecorded, onProblem });
  useLayoutEffect(() => {
    state = recorder;
  });
  return null;
}
const toggle = () => act(async () => state.toggle());
const pause = () => act(async () => state.pause());

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  admit.mockResolvedValue(true);
  env.log.length = 0;
  Object.assign(env.state, { recording: false, playing: false, granted: true });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  releaseCallAudio(Promise.resolve());
  await Promise.resolve();
});

it("gives one file after pause and go on", async () => {
  await toggle();
  await pause();
  expect(state).toMatchObject({ recording: true, paused: true });
  expect(onRecorded).not.toHaveBeenCalled();
  await act(async () => state.goOn());
  expect(state).toMatchObject({ recording: true, paused: false });
  await toggle();
  expect(env.log).toEqual(["prepare", "record", "pause", "record", "stop"]);
  expect(onRecorded).toHaveBeenCalledOnce();
  expect(onRecorded.mock.calls[0][0]).toMatchObject({ uri: "file:///note.m4a" });
  expect(state.recording).toBe(false);
});

it.each([false, true])("a call that starts ends the recording and keeps the note (paused: %s)", async (paused) => {
  await toggle();
  if (paused) await pause();
  await act(async () => holdCallAudio());
  expect(env.log.at(-1)).toBe("stop");
  expect(onRecorded).toHaveBeenCalledOnce();
  expect(onProblem).toHaveBeenLastCalledWith("The call stopped your recording. The voice note is kept.");
  expect(state).toMatchObject({ recording: false, paused: false });
});

it("records and plays nothing during a call", async () => {
  await act(async () => holdCallAudio());
  await toggle();
  expect(onProblem).toHaveBeenLastCalledWith(CALL_AUDIO_RECORD);
  await act(async () => state.playPreview());
  expect(onProblem).toHaveBeenLastCalledWith(CALL_AUDIO_PLAY);
  expect(env.log).toEqual([]);
});

it("says when the phone does not allow the microphone", async () => {
  env.state.granted = false;
  await toggle();
  expect(state).toMatchObject({ denied: true, recording: false });
  expect(onProblem).toHaveBeenLastCalledWith("Microphone access is disabled.");
  env.state.granted = true;
  await toggle();
  expect(state).toMatchObject({ denied: false, recording: true });
});

it("measures the sound for the bars, and plays a note from the start again after its end", async () => {
  expect(env.recorderWith).toHaveBeenLastCalledWith(expect.objectContaining({ isMeteringEnabled: true }));
  await act(async () => state.playPreview());
  expect(env.log).toEqual(["play"]);
  env.player.currentTime = env.player.duration;
  await act(async () => state.playPreview());
  expect(env.log).toEqual(["play", "seek 0", "play"]);
  env.player.currentTime = 0;
});

it("does not record while files cannot be checked", async () => {
  admit.mockResolvedValue(false);
  await toggle();
  expect(state.recording).toBe(false);
  expect(env.log).toEqual([]);
});

it("deletes a note that is thrown away or left behind", async () => {
  await toggle();
  await act(async () => state.discard());
  expect(env.log.slice(-2)).toEqual(["stop", "delete"]);
  expect(state.recording).toBe(false);
  await toggle();
  await pause();
  await act(async () => root.unmount());
  expect(env.log.slice(-2)).toEqual(["stop", "delete"]);
  expect(onRecorded).not.toHaveBeenCalled();
});

it("waits while the person is in another app, and goes on in the same note", async () => {
  await toggle();
  await act(async () => app.tell("background"));
  expect(state.recording).toBe(true);
  expect(state.paused).toBe(true);
  expect(env.state.recording).toBe(false);
  await act(async () => app.tell("active"));
  expect(state.paused).toBe(true);
  await act(async () => state.goOn());
  expect(state.paused).toBe(false);
  await toggle();
  expect(onRecorded).toHaveBeenCalledOnce();
});
