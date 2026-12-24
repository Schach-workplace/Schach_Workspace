// @vitest-environment happy-dom
// C-CALL-02: the newest first, one at a time, 5 seconds. An error stays; the weak network as long as it lasts.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CallNotice } from "../../../ui/CallNotice";
import { callNotices, useCallNotices, type CallNoticesInput } from "./useCallNotices";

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
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 2, fontScale: 1 }),
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      announceForAccessibility: () => undefined,
    },
  };
});

const calm: CallNoticesInput = {
  other: "Aditi",
  video: true,
  microphoneOn: true,
  cameraOn: true,
  onMicrophone: vi.fn(),
  onCamera: vi.fn(),
  onSettings: vi.fn(),
  reconnecting: false,
};
let root: Root;
let host: HTMLElement;
function Page(input: CallNoticesInput) {
  return <CallNotice notices={useCallNotices(input)} />;
}
const show = (changes: Partial<CallNoticesInput> = {}) => act(async () => root.render(<Page {...calm} {...changes} />));
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.clearAllMocks();
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("says nothing when all is well", async () => {
  await show();
  expect(host.textContent).toBe("");
});

it("shows the newest first, one at a time, each for 5 seconds", async () => {
  await show({ microphoneOn: false });
  expect(host.textContent).toBe("Your microphone is off. Aditi cannot hear you.Turn on");
  await wait(2000);
  // The camera goes off later, so it is told first, although the microphone is more important.
  await show({ microphoneOn: false, cameraOn: false });
  expect(host.textContent).toBe("Your camera is off. Aditi sees your initials.Turn on");
  await wait(5000);
  expect(host.textContent).toContain("Your microphone is off.");
  await wait(5000);
  expect(host.textContent).toBe("");
});

it("tells the microphone first when both are off from the beginning", async () => {
  await show({ microphoneOn: false, cameraOn: false });
  expect(host.textContent).toContain("Your microphone is off.");
});

it("turns the microphone on, and only by the person", async () => {
  await show({ microphoneOn: false, askedBy: "Aditi" });
  expect(host.textContent).toContain("Aditi asks you to turn on your microphone.");
  expect(calm.onMicrophone).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLElement>('[role="button"]')?.click());
  expect(calm.onMicrophone).toHaveBeenCalledTimes(1);
});

it("tells a new question for the microphone again, and the old one only once", async () => {
  const asked = (askedAt: string) => show({ microphoneOn: false, askedBy: "Aditi", askedAt });
  await asked("10:00:00");
  await wait(5000);
  await wait(5000);
  expect(host.textContent).toBe("");
  await asked("10:00:00");
  expect(host.textContent).toBe("");
  await asked("10:00:11");
  expect(host.textContent).toContain("Aditi asks you to turn on your microphone.");
});

it("says that video is new instead of only that my camera is off", async () => {
  const videoIsNew = "Aditi turned on video. Your camera stays off.";
  await show({ cameraOn: false, videoIsNew });
  expect(host.textContent).toBe(`${videoIsNew}Turn on`);
  expect(calm.onCamera).not.toHaveBeenCalled();
  expect(callNotices({ ...calm, videoIsNew })).toEqual([]);
});

it("keeps the weak network as long as it lasts, and a problem until it is solved", async () => {
  await show({ reconnecting: true });
  await wait(60_000);
  expect(host.textContent).toBe("Weak network. Connecting again…");
  await show();
  expect(host.textContent).toBe("");
  await show({ problems: ["Could not change the microphone: In use"] });
  await wait(60_000);
  expect(host.textContent).toBe("Could not change the microphone: In use");
  await show();
  expect(host.textContent).toBe("");
});

it("says that the camera is blocked, with the way to Settings", async () => {
  await show({ cameraOn: false, cameraBlocked: true });
  expect(host.textContent).toBe("Your camera is blockedOpen Settings");
  await act(async () => host.querySelector<HTMLElement>('[role="button"]')?.click());
  expect(calm.onSettings).toHaveBeenCalledTimes(1);
});

it("says that the other person cannot be heard; Ask only when the server can ask", async () => {
  await show({ otherMuted: true });
  expect(host.textContent).toBe("Aditi’s microphone is off.");
  const onAskUnmute = vi.fn();
  expect(callNotices({ ...calm, otherMuted: true, onAskUnmute })[0].action?.label).toBe("Ask");
});

it("speaks of no camera in a voice call, and of no microphone to a person who only listens", () => {
  expect(callNotices({ ...calm, video: false, cameraOn: false, otherMuted: true })).toEqual([]);
  expect(callNotices({ ...calm, maySpeak: false, microphoneOn: false })).toEqual([]);
});

it("tells who presents and what happened on the phone", () => {
  const notices = callNotices({ ...calm, presenter: "Aditi", told: ["", "Headset connected.", "Headset connected."] });
  expect(notices.map(({ text }) => text)).toEqual(["Headset connected.", "Aditi is presenting."]);
});
