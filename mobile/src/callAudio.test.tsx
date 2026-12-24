// @vitest-environment happy-dom
// T041 fix round 1: voice notes and the call share the phone's one audio session.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  log: [] as string[],
  playing: false,
  recording: false,
  permission: undefined as undefined | (() => Promise<unknown>),
  file: undefined as unknown,
  say: vi.fn(),
}));
vi.mock("expo-audio", () => ({
  AudioModule: { requestRecordingPermissionsAsync: () => env.permission!() },
  RecordingPresets: { HIGH_QUALITY: {} },
  setAudioModeAsync: async (mode: { allowsRecording: boolean }) => void env.log.push(`mode:${mode.allowsRecording}`),
  useAudioPlayerStatus: () => ({ playing: env.playing, currentTime: 0, duration: 4, isLoaded: true, didJustFinish: false }),
  useAudioPlayer: () => player,
  useAudioRecorder: () => recorder,
}));
const player = {
  get playing() { return env.playing; },
  play: () => { env.playing = true; env.log.push("play"); },
  pause: () => { env.playing = false; env.log.push("pause"); },
  seekTo: async () => {},
};
const recorder = {
  get isRecording() { return env.recording; },
  uri: "file:///note.m4a",
  prepareToRecordAsync: async () => {},
  record: () => { env.recording = true; env.log.push("record"); },
  stop: async () => { env.recording = false; env.log.push("stop"); },
};
vi.mock("expo-file-system", () => ({ File: class { uri = "file:///note.m4a"; size = 9; exists = true; delete() {} }, Paths: { cache: {} } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "id" }));
vi.mock("expo-sharing", () => ({}));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-image-picker", () => ({}));
vi.mock("./client", () => ({ client: { generation: 1, endpoint: "https://s", userId: "u", token: "t" } }));
vi.mock("./mediaUploads", () => ({ listenForUploadResume: () => {} }));
vi.mock("./communicationReadiness", () => ({ useCommunicationReadiness: () => ({ readiness: undefined, admit: async () => true }) }));
vi.mock("./features/chat/parts/VoiceWaveforms", () => ({ useVoiceWaveform: () => ({ duration: 4, bars: [1] }) }));
vi.mock("./ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("./ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("./RecordingVideo", () => ({ default: () => null }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return { ...web, Platform: { ...web.Platform, OS: "ios" } };
});
const plain = ({ title, onPress, disabled }: any) => createElement("button", { onClick: onPress, disabled }, title);
vi.mock("./ButtonCompat", () => ({ Button: (props: any) => plain(props) }));
vi.mock("./ConnectUI", () => ({ ui: {}, Action: (props: any) => plain(props) }));

import { CALL_AUDIO_PLAY, CALL_AUDIO_RECORD, callHoldsAudio, holdCallAudio, releaseCallAudio } from "./callAudio";
import { VoiceNote } from "./features/chat/VoiceNote";
import { splitSentence } from "./features/shell/messages";
import Media from "./Media";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let container: HTMLDivElement;
let root: Root;
const press = (label: string) =>
  act(async () =>
    [...container.querySelectorAll<HTMLElement>("button,[role=button]")]
      .find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)!
      .click(),
  );
const PLAY = "Play voice note from Test Person";
let active = false;
const note = () =>
  act(async () =>
    root.render(
      createElement(VoiceNote, {
        recording: { id: "r", fileName: "note", kind: "audio", size: 9 } as any,
        name: "Test Person", time: "10:04 am", company: "c", conversation: "v", active, onPlay: () => void (active = true),
      }),
    ),
  );
const media = () =>
  act(async () =>
    root.render(createElement(Media as any, { company: "c", conversation: "v", disabled: false, onSent: async () => {} })),
  );
beforeEach(() => {
  Object.assign(env, { log: [], playing: false, recording: false, permission: async () => ({ granted: true }) });
  env.say.mockReset();
  active = false;
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks(); // the clock
  releaseCallAudio(Promise.resolve());
  await Promise.resolve();
  expect(callHoldsAudio()).toBe(false);
});

it("never touches the audio session for a voice note during a call, and says why", async () => {
  // Every look at the clock is one second later, so that no tap counts as a double tap
  let clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  await holdCallAudio();
  await note();
  await press(PLAY);
  expect(env.log).toEqual([]);
  expect(active).toBe(false);
  expect(env.say).toHaveBeenCalledExactlyOnceWith({ kind: "info", ...splitSentence(CALL_AUDIO_PLAY) });
  // After the call it plays.
  await act(async () => releaseCallAudio(Promise.resolve()));
  await press(PLAY);
  expect(env.say).toHaveBeenCalledOnce();
  await note();
  expect(env.log).toEqual(["mode:false", "play"]);
});

it("stops a playing note before the call's session starts, and does not resume it by itself", async () => {
  active = true;
  await note();
  expect(env.log).toEqual(["mode:false", "play"]);
  vi.useFakeTimers();
  let ready = false;
  await act(async () => void holdCallAudio().then(() => (ready = true)));
  expect(env.log.at(-1)).toBe("pause");
  // expo-audio deactivates the session 100 ms after a pause: the call waits it out.
  await act(async () => void (await vi.advanceTimersByTimeAsync(150)));
  expect(ready).toBe(false);
  await act(async () => void (await vi.advanceTimersByTimeAsync(150)));
  expect(ready).toBe(true);
  vi.useRealTimers();
  await act(async () => releaseCallAudio(Promise.resolve()));
  await note();
  expect(env.log.filter((entry) => entry === "play").length).toBe(1);
  await press(PLAY);
  expect(env.log.filter((entry) => entry === "play").length).toBe(2);
});

it("records nothing during a call, even when the call starts at the permission question", async () => {
  await media();
  await holdCallAudio();
  await press("Record voice note");
  expect(container.textContent).toContain(CALL_AUDIO_RECORD);
  expect(env.log).toEqual([]);
  await act(async () => releaseCallAudio(Promise.resolve()));
  env.permission = async () => {
    await holdCallAudio();
    return { granted: true };
  };
  await press("Record voice note");
  expect(env.log).toEqual([]);
  expect(container.textContent).toContain(CALL_AUDIO_RECORD);
});

it("ends and keeps a recording when a call starts", async () => {
  await media();
  await press("Record voice note");
  expect(env.log).toEqual(["mode:true", "record"]);
  await act(async () => holdCallAudio());
  expect(env.log.at(-1)).toBe("stop");
  expect(container.textContent).toContain("The voice note is kept.");
  expect(container.textContent).toContain("Voice note.m4a");
  // Its preview waits for the end of the call too.
  await press("Play preview");
  expect(env.log.at(-1)).toBe("stop");
  expect(container.textContent).toContain(CALL_AUDIO_PLAY);
});

it("leaves the audio with a call that started while the last one was ending", async () => {
  await holdCallAudio();
  let stopped = () => {};
  releaseCallAudio(new Promise<void>((resolve) => (stopped = resolve)));
  await holdCallAudio();
  stopped();
  await Promise.resolve();
  await Promise.resolve();
  expect(callHoldsAudio()).toBe(true);
});
