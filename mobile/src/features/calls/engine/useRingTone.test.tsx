// @vitest-environment happy-dom
// U-CALL-10: no sound after the answer, the cancel or the end, and none while the phone's own call screen rings.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { holdCallAudio, releaseCallAudio } from "../../../callAudio";
import { ringToneBytes, type RingSound } from "./ringToneSound";
import { RING_VIBRATION, useRingTone } from "./useRingTone";

const env = vi.hoisted(() => ({
  os: "android",
  phoneRings: false,
  players: [] as { loop: boolean; play: () => void; pause: () => void; remove: () => void; on: boolean }[],
  vibrate: vi.fn(),
  cancel: vi.fn(),
  write: vi.fn(async () => undefined),
}));
vi.mock("react-native", () => ({
  Platform: { get OS() { return env.os; } },
  Vibration: { vibrate: env.vibrate, cancel: env.cancel },
}));
vi.mock("expo-audio", () => ({
  createAudioPlayer: () => {
    const player = {
      loop: false,
      on: false,
      play: () => void (player.on = true),
      pause: () => void (player.on = false),
      remove: vi.fn(),
    };
    env.players.push(player);
    return player;
  },
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: class {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    create() {}
    write = env.write;
  },
}));
vi.mock("../../../callsNative/inApp", () => ({ nativelyRinging: () => env.phoneRings }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: ReturnType<typeof createRoot>;
function Page({ sound }: { sound: RingSound | null }) {
  useRingTone(sound, "call");
  return null;
}
const show = (sound: RingSound | null) => act(async () => root.render(<Page sound={sound} />));
const heard = () => env.players.filter((player) => player.on).length;

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(env, { os: "android", phoneRings: false, players: [] });
  vi.clearAllMocks();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("plays a soft tone for the caller, again and again, and stops at once", async () => {
  await show("waiting");
  expect(heard()).toBe(1);
  expect(env.players[0].loop).toBe(true);
  expect(env.vibrate).not.toHaveBeenCalled();
  await show(null);
  expect(heard()).toBe(0);
  expect(env.players[0].remove).toHaveBeenCalledTimes(1);
});

it.each(["android", "ios"])("lets the phone play the caller's tone as a part of the call (%s)", async (os) => {
  env.os = os;
  const startWaitingTone = vi.fn();
  const stopWaitingTone = vi.fn();
  const scope = globalThis as { expo?: unknown };
  const before = scope.expo;
  scope.expo = { modules: { SchachCallMedia: { capabilities: () => ({}), startWaitingTone, stopWaitingTone } } };
  try {
    await show("waiting");
    expect(startWaitingTone).toHaveBeenCalledExactlyOnceWith("cache/call-waiting.wav");
    expect(env.players).toHaveLength(0);
    await show(null);
    expect(stopWaitingTone).toHaveBeenCalled();
    // The ring of the person who is called has no call yet, so it stays as it was
    await show("ringing");
    expect(heard()).toBe(1);
    expect(startWaitingTone).toHaveBeenCalledTimes(1);
  } finally {
    await show(null);
    scope.expo = before;
  }
});

it("rings and shakes for the person who is called, until the page goes away", async () => {
  await show("ringing");
  expect(heard()).toBe(1);
  expect(env.vibrate).toHaveBeenCalledExactlyOnceWith(RING_VIBRATION, true);
  await act(async () => root.unmount());
  expect(heard()).toBe(0);
  expect(env.cancel).toHaveBeenCalled();
  root = createRoot(document.createElement("div"));
});

it("is silent when the call takes the sound", async () => {
  await show("ringing");
  await act(async () => {
    const taken = holdCallAudio();
    await vi.advanceTimersByTimeAsync(300);
    await taken;
  });
  expect(heard()).toBe(0);
  expect(env.cancel).toHaveBeenCalled();
  releaseCallAudio(Promise.resolve());
});

it("does not start when the call was over before the sound was ready", async () => {
  await act(async () => {
    root.render(<Page sound="waiting" />);
  });
  await show(null);
  await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
  expect(heard()).toBe(0);
});

it("leaves the ringing to the phone's own call screen, also when that begins later", async () => {
  env.phoneRings = true;
  await show("ringing");
  expect(env.players).toHaveLength(0);
  expect(env.vibrate).not.toHaveBeenCalled();
  env.phoneRings = false;
  await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
  expect(heard()).toBe(1);
  env.phoneRings = true;
  await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
  expect(heard()).toBe(0);
});

it("does not touch the sound of a running call on an iPhone when the app has no part for it", async () => {
  env.os = "ios";
  await show("waiting");
  expect(env.players).toHaveLength(0);
});

it("makes a sound file a phone can read", () => {
  const bytes = ringToneBytes("waiting");
  expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("RIFF");
  expect(new TextDecoder().decode(bytes.slice(8, 12))).toBe("WAVE");
  const samples = new Int16Array(bytes.buffer, 44);
  expect(samples).toHaveLength(3 * 8000);
  expect(Math.max(...samples)).toBeGreaterThan(5000);
  // "tru tru": a tone, a short pause, a tone. The long pause after it is silent.
  const quiet = (from: number, to: number) => samples.slice(from * 8000, to * 8000).every((sample) => sample === 0);
  expect([quiet(0, 0.4), quiet(0.4, 0.6), quiet(0.6, 1), quiet(1, 3)]).toEqual([false, true, false, true]);
});
