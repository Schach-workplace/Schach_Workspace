// @vitest-environment happy-dom
// C-CALL-01: the page of a call: name, time, buttons and what a screen reader hears.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CallControls, type CallControlsProps } from "../parts/CallControls";
import { callClock } from "../parts/callTime";
import { callLine, CallScreen, type CallScreenProps } from "./CallScreen";
import { VoiceStage, type VoiceStageProps } from "./VoiceStage";

const phone = vi.hoisted(() => ({ fontScale: 1 }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: phone.fontScale }),
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => undefined,
    },
  };
});

const aditi = { id: "u2", name: "Aditi Rao" };
const media = { microphoneOn: true, cameraOn: true, toggleMicrophone: vi.fn(async () => {}), toggleCamera: vi.fn(async () => {}) };
const act1 = { onSound: vi.fn(), onMore: vi.fn(), onEnd: vi.fn(), onBack: vi.fn(), onChat: vi.fn() };

let root: Root;
let host: HTMLElement;
const show = (element: ReactElement) => act(async () => root.render(element));
const page = (
  screen: Partial<CallScreenProps> = {},
  controls: Partial<CallControlsProps> = {},
  voice: Partial<VoiceStageProps> = {},
) =>
  show(
    <CallScreen
      title={aditi.name}
      video={false}
      clock="4:12"
      onBack={act1.onBack}
      onChat={act1.onChat}
      people={2}
      stage={<VoiceStage person={aditi} clock="4:12" {...voice} />}
      notices={[]}
      controls={<CallControls media={media} onSound={act1.onSound} onMore={act1.onMore} onEnd={act1.onEnd} {...controls} />}
      {...screen}
    />,
  );
const spoken = () => [...host.querySelectorAll('[role="button"]')].map((one) => one.getAttribute("aria-label") ?? one.textContent);
const press = (label: string) =>
  act(async () => {
    const button = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    if (!button) throw new Error(`No button ${label}. There are: ${spoken().join(" | ")}`);
    button.click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  phone.fontScale = 1;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

it("shows the name, the time and the number of people", async () => {
  await page();
  expect(host.textContent).toContain("Aditi Rao");
  expect(host.textContent).toContain("4:12, voice call");
  expect(host.querySelector('[aria-label="People in the call, 2"]')?.textContent).toBe("2");
});

it("has Mic, Sound, More and End in a voice call; Video and Present are not there", async () => {
  await page();
  expect(spoken()).toEqual([
    "Back to chat. The call keeps running",
    "Chat",
    "Mic on. Turn microphone off",
    "Sound. Choose where you hear the call",
    "More. More actions",
    "End call",
  ]);
  await press("Mic on. Turn microphone off");
  await press("Sound. Choose where you hear the call");
  await press("More. More actions");
  await press("End call");
  await press("Back to chat. The call keeps running");
  await press("Chat");
  expect(media.toggleMicrophone).toHaveBeenCalledTimes(1);
  for (const one of Object.values(act1)) expect(one).toHaveBeenCalledTimes(1);
});

it("says as a word that the microphone and the camera are off", async () => {
  await page({ video: true }, { camera: true, media: { ...media, microphoneOn: false, cameraOn: false } });
  expect(spoken()).toContain("Mic off. Turn microphone on");
  expect(spoken()).toContain("Video off. Turn camera on");
  expect(host.textContent).toContain("Mic off");
  expect(host.textContent).toContain("4:12, video call");
});

it("has no microphone button for a person who may not speak", async () => {
  await page({}, { microphone: false });
  expect(spoken().some((label) => label?.startsWith("Mic"))).toBe(false);
});

it("offers video in a voice call only when the server can do it, and waits while it begins", async () => {
  const onTurnOnVideo = vi.fn();
  const words = "Video off. Turn on video. The others keep their camera off";
  await page({}, { onTurnOnVideo });
  await press(words);
  expect(onTurnOnVideo).toHaveBeenCalledTimes(1);
  expect(media.toggleCamera).not.toHaveBeenCalled();
  await page({}, { onTurnOnVideo, turningOnVideo: true });
  await press(words);
  expect(onTurnOnVideo).toHaveBeenCalledTimes(1);
});

it("has Hold to talk in the place of the microphone while push to talk is on", async () => {
  const talk = { talking: false, press: async () => {}, release: async () => {} };
  await page({}, { media: { ...media, talk: talk as never, talkOn: false } });
  expect(spoken()).toContain("Mic on. Turn microphone off");
  await page({}, { media: { ...media, talk: talk as never, talkOn: true } });
  expect(spoken()).toContain("Mic off. Hold to talk");
  expect(spoken()).not.toContain("Mic on. Turn microphone off");
});

it("marks new messages with a dot and with words", async () => {
  await page({ news: true });
  expect(spoken()).toContain("Chat, new messages");
  expect(host.querySelector('[data-testid="call-chat-news"]')).not.toBeNull();
});

it("says Connecting without a time, and while the connection comes back", () => {
  expect(callLine(false, "", false)).toBe("Connecting, voice call");
  expect(callLine(true, "4:12", true)).toBe("Connecting, 4:12, video call");
  expect(callLine(false, "4:12", false)).toBe("4:12, voice call");
});

it("counts the time like a clock", () => {
  expect([callClock(-5), callClock(9_999), callClock(252_000), callClock(3_852_000)]).toEqual(["0:00", "0:09", "4:12", "1:04:12"]);
});

it("says that the other microphone is off, and offers to ask only when the server can", async () => {
  await page({}, {}, { muted: true });
  expect(host.textContent).toContain("Aditi’s microphone is off");
  expect(spoken()).not.toContain("Ask to unmute");
  const onAskUnmute = vi.fn();
  await page({}, {}, { muted: true, onAskUnmute });
  await press("Ask to unmute");
  expect(onAskUnmute).toHaveBeenCalledTimes(1);
});

it("cuts nothing off with very large text", async () => {
  phone.fontScale = 2;
  const name = "Venkatanarasimharajuvaripeta Krishnamurthy Iyer";
  await page({ title: name }, { camera: true });
  expect(host.textContent).toContain(name);
  expect(spoken()).toContain("Mic on. Turn microphone off");
  expect(spoken().at(-1)).toBe("End call");
  // One line with dots would hide the end of the name.
  expect(host.querySelector('[role="heading"]')?.getAttribute("style") ?? "").not.toContain("line-clamp");
});
