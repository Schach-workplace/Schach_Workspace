// @vitest-environment happy-dom
// C-CHAT-07: the voice recorder bar: spoken names, pause, no microphone right, a call, a note that is not sent.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { holdCallAudio, releaseCallAudio } from "../../../callAudio";
import { clearAllDrafts } from "../../../conversationDrafts";
import { MessageProvider } from "../../../ui/Message";
import { MessageBox } from "./MessageBox";
import { barHeight } from "./VoiceRecorderBar";

const env = vi.hoisted(() => {
  const state = { recording: false, granted: true };
  const log: string[] = [];
  return {
    clock: 1_000_000,
    state,
    log,
    openSettings: vi.fn(async () => {}),
    send: vi.fn(async () => {}),
    canScan: vi.fn(async () => true),
    fail: (_reason: string) => {},
    // One object each: a new one would mean a new measurement
    status: { isRecording: true, durationMillis: 7400, metering: -20 },
    played: { playing: false, currentTime: 0, duration: 7.4 },
    recorder: {
      get isRecording() {
        return state.recording;
      },
      uri: "file:///note.m4a",
      prepareToRecordAsync: async () => {},
      record: () => {
        state.recording = true;
        log.push("record");
      },
      pause: () => {
        state.recording = false;
        log.push("pause");
      },
      stop: async () => {
        state.recording = false;
        log.push("stop");
      },
    },
    player: { playing: false, currentTime: 0, duration: 7.4, play: () => log.push("play"), pause: () => {} },
  };
});
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("expo-audio", () => ({
  AudioModule: { requestRecordingPermissionsAsync: async () => ({ granted: env.state.granted }) },
  RecordingPresets: { HIGH_QUALITY: {} },
  setAudioModeAsync: async () => {},
  useAudioRecorder: () => env.recorder,
  useAudioPlayer: () => env.player,
  useAudioRecorderState: () => env.status,
  useAudioPlayerStatus: () => env.played,
}));
vi.mock("expo-file-system", () => ({
  File: class {
    exists = true;
    constructor(public uri: string) {}
    delete() {
      this.exists = false;
      env.log.push("delete");
    }
  },
}));
vi.mock("../../../client", () => ({ client: { generation: 1 } }));
vi.mock("../../../capture", () => ({
  captureOwner: () => ({ dismissPreview: () => {} }),
  chatCaptureScope: () => ({}),
}));
// The way to the server has its own tests (useChatUpload.test.tsx)
vi.mock("../logic/useChatUpload", async () => {
  const { useLayoutEffect, useState } = await import("react");
  return {
    useChatUpload: () => {
      const [kept, setKept] = useState<{ file: unknown; name: string } | null>(null);
      const [error, setError] = useState("");
      useLayoutEffect(() => {
        env.fail = setError;
      });
      return {
        file: kept?.file ?? null,
        name: kept?.name ?? "",
        keep: (file: unknown, name: string) => setKept({ file, name }),
        discard: () => {
          env.log.push("discard");
          setKept(null);
        },
        send: env.send,
        canScan: env.canScan,
        error,
        setError,
        busy: false,
        waiting: false,
        canCancel: false,
        cancel: () => {},
      };
    },
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Linking: { openSettings: env.openSettings },
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      getRecommendedTimeoutMillis: async (time: number) => time,
    },
  };
});

let root: Root;
let host: HTMLElement;
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing is called ${label} in ${host.innerHTML}`);
    button.click();
  });
const dialog = () => host.querySelector("[role=dialog]");

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  // Two presses of a test are never one double tap
  vi.spyOn(Date, "now").mockImplementation(() => (env.clock += 1000));
  env.canScan.mockResolvedValue(true);
  env.log.length = 0;
  Object.assign(env.state, { recording: false, granted: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <MessageProvider>
        <MessageBox
          scope={{ serverOrigin: "https://one.test", companyId: "c", userId: "me", conversationId: "room" }}
          to="Aditi Rao"
          members={[]}
          names={{}}
          canMentionAll={false}
          onSend={async () => {}}
          voice={{ onSent: async () => {} }}
        />
      </MessageProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  releaseCallAudio(Promise.resolve());
  await Promise.resolve();
  clearAllDrafts();
  vi.restoreAllMocks();
});

it("has a spoken name for delete, pause and send, and sends one note after a pause", async () => {
  await press("Record a voice note");
  expect(find("Message Aditi Rao")).toBeNull();
  expect(find("Delete recording")).not.toBeNull();
  expect(find("Send voice note")).not.toBeNull();
  expect(find("Recording, 7 seconds")?.textContent).toBe("0:07");
  await press("Pause recording");
  expect(host.textContent).toContain("Paused");
  expect(find("Paused, 7 seconds")).not.toBeNull();
  await press("Go on recording");
  await press("Send voice note");
  expect(env.log).toEqual(["record", "pause", "record", "stop"]);
  expect(env.send).toHaveBeenCalledOnce();
});

it("deletes the note and gives the message box back", async () => {
  await press("Record a voice note");
  await press("Delete recording");
  expect(env.log).toEqual(["record", "stop", "delete"]);
  expect(env.send).not.toHaveBeenCalled();
  expect(find("Message Aditi Rao")).not.toBeNull();
});

it("explains a microphone that is off, and opens the settings", async () => {
  env.state.granted = false;
  await press("Record a voice note");
  expect(env.log).toEqual([]);
  expect(dialog()?.textContent).toContain("The microphone is off for this app");
  await press("Open Settings");
  expect(env.openSettings).toHaveBeenCalledOnce();
  expect(dialog()).toBeNull();
  env.state.granted = true;
  await press("Record a voice note");
  expect(env.log).toEqual(["record"]);
});

it("records nothing during a call, and keeps the note when a call comes in", async () => {
  await act(async () => holdCallAudio());
  await press("Record a voice note");
  expect(env.log).toEqual([]);
  expect(host.textContent).toContain("You can record voice notes after the call");
  await act(async () => releaseCallAudio(Promise.resolve()));

  await press("Record a voice note");
  await act(async () => holdCallAudio());
  expect(host.textContent).toContain("The call stopped your recording");
  expect(host.textContent).toContain("0:07");
  expect(find("Play voice note")).not.toBeNull();
  expect(env.send).not.toHaveBeenCalled();
  await press("Send voice note");
  expect(env.send).toHaveBeenCalledOnce();
});

it("does not record while the server cannot check files, and says it", async () => {
  env.canScan.mockResolvedValue(false);
  await press("Record a voice note");
  expect(env.log).toEqual([]);
  expect(host.textContent).toContain("Voice notes do not work now");
});

it("keeps a note that was not sent, tries again, and asks before it deletes it", async () => {
  env.send.mockImplementationOnce(async () => env.fail("The connection was lost."));
  await press("Record a voice note");
  await press("Send voice note");
  expect(host.textContent).toContain("Voice note not sent");
  await press("Try again");
  expect(env.send).toHaveBeenCalledTimes(2);
  await press("Delete voice note");
  expect(dialog()?.textContent).toContain("The note can already be in the chat.");
  expect(env.log).not.toContain("discard");
  await press("Delete");
  expect(env.log).toContain("discard");
  expect(find("Message Aditi Rao")).not.toBeNull();
});

it("draws the measured sound, and nothing where nothing was measured", () => {
  expect(barHeight(undefined)).toBe(barHeight(-160));
  expect(barHeight(Number.NaN)).toBe(barHeight(-60));
  expect(barHeight(-30)).toBeGreaterThan(barHeight(-60));
  expect(barHeight(0)).toBeGreaterThan(barHeight(-30));
  expect(barHeight(6)).toBe(barHeight(0));
});
