// @vitest-environment happy-dom
// M9-T09.2: the microphone runs only during the test, and everything is given back before the call.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { holdCallAudio, releaseCallAudio } from "../../../callAudio";
import { levelOf, LISTEN_MS, TONE_MS, useDevicePreview } from "./useDevicePreview";

const env = vi.hoisted(() => {
  const log: string[] = [];
  const phone = { granted: true, metering: -60 };
  return {
    log,
    phone,
    recorder: {
      uri: "file:///test.m4a",
      prepareToRecordAsync: async () => void log.push("prepare"),
      record: () => void log.push("record"),
      stop: async () => void log.push("stop"),
      getStatus: () => ({ metering: phone.metering }),
    },
  };
});
vi.mock("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  getRecordingPermissionsAsync: async () => ({ granted: env.phone.granted }),
  setAudioModeAsync: async () => {},
  useAudioRecorder: () => env.recorder,
  createAudioPlayer: () => ({
    play: () => void env.log.push("tone"),
    pause: () => {},
    remove: () => void env.log.push("tone away"),
  }),
}));
vi.mock("expo-file-system", () => ({
  File: class {
    exists = true;
    delete() {
      env.log.push("delete");
    }
  },
}));
vi.mock("../../calls/engine/ringToneSound", () => ({ ringToneFile: async () => "file:///tone.wav" }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }));

let preview: ReturnType<typeof useDevicePreview>;
let root: Root;
let open: boolean;
function Probe({ microphone }: { microphone: boolean }) {
  const state = useDevicePreview({ microphone, earpiece: false });
  useLayoutEffect(() => {
    preview = state;
  });
  return null;
}
const render = (microphone = true) => act(async () => root.render(createElement(Probe, { microphone })));
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const start = async () => {
  await act(async () => preview.start());
  await pass(0);
};

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  env.log.length = 0;
  Object.assign(env.phone, { granted: true, metering: -60 });
  root = createRoot(document.createElement("div"));
  open = true;
});
afterEach(async () => {
  if (open) await act(async () => root.unmount());
  releaseCallAudio(Promise.resolve());
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
});

it("turns decibels into a level: a quiet room is nothing", () => {
  expect(levelOf(undefined)).toBe(0);
  expect(levelOf(-160)).toBe(0);
  expect(levelOf(-45)).toBe(0);
  expect(levelOf(-20)).toBeCloseTo(0.5);
  expect(levelOf(0)).toBe(1);
});

it("never turns on the microphone by itself", async () => {
  await render();
  await pass(5000);
  expect(env.log).toEqual([]);
  expect(preview).toMatchObject({ step: "off", heard: false });
});

it("plays the tone, listens, and says that it hears the person only after a real sound", async () => {
  await render();
  await start();
  expect(preview.step).toBe("sound");
  await pass(TONE_MS);
  expect(preview.step).toBe("listening");
  await pass(500);
  expect(preview.heard).toBe(false);
  env.phone.metering = -15;
  await pass(200);
  expect(preview.heard).toBe(true);
  expect(preview.level).toBeGreaterThan(0.5);
  await pass(LISTEN_MS);
  expect(preview).toMatchObject({ step: "off", heard: true, problem: "" });
  expect(env.log).toEqual(["tone", "tone away", "prepare", "record", "stop", "delete"]);
});

it("says when it heard nothing", async () => {
  await render();
  await start();
  await pass(TONE_MS);
  await pass(LISTEN_MS);
  expect(preview.problem).toMatch(/did not hear you/);
  expect(preview.heard).toBe(false);
});

it("tests only the sound when the microphone is off or not allowed", async () => {
  await render(false);
  await start();
  await pass(TONE_MS);
  env.phone.granted = false;
  await render();
  await start();
  await pass(TONE_MS);
  expect(preview.step).toBe("off");
  expect(env.log).toEqual(["tone", "tone away", "tone", "tone away"]);
});

it("gives the microphone back to the call and does not start during a call", async () => {
  await render();
  await start();
  await pass(TONE_MS);
  env.log.length = 0;
  await act(async () => {
    void holdCallAudio();
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(env.log).toEqual(["stop", "delete"]);
  expect(preview.step).toBe("off");
  await start();
  expect(env.log).toEqual(["stop", "delete"]);
  expect(preview.problem).toMatch(/after your call/);
});

it("ends the test when the page goes away during the tone", async () => {
  await render();
  await start();
  await act(async () => root.unmount());
  open = false;
  await vi.advanceTimersByTimeAsync(TONE_MS);
  expect(env.log).toEqual(["tone", "tone away"]);
});
