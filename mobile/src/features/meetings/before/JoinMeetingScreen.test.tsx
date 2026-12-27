// @vitest-environment happy-dom
// M9-T09.3 and .4: what the page before a meeting says and offers. The steps themselves are in useJoinMeeting.test.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { JoinMeetingScreen } from "./JoinMeetingScreen";

const env = vi.hoisted(() => ({
  join: {} as any,
  preview: {} as any,
  facts: null as any,
  openSettings: vi.fn(),
  comeBack: (_state: string) => {},
}));
vi.mock("../../../client", () => ({ client: { request: vi.fn(async () => ({ people: [] })) } }));
vi.mock("./useJoinMeeting", () => ({ useJoinMeeting: () => env.join }));
vi.mock("./useDevicePreview", () => ({ useDevicePreview: () => env.preview }));
vi.mock("./useSoundChoice", () => ({
  soundWords: { speaker: "Phone speaker", earpiece: "Phone at your ear" },
  useSoundChoice: () => ({ route: "speaker", options: [], choose: vi.fn() }),
}));
vi.mock("../../calls/engine/useCallFacts", () => ({ useCallFacts: () => ({ facts: env.facts }) }));
vi.mock("../../calls/incoming/ConsentSheet", () => ({ ConsentSheet: () => null }));
vi.mock("../../calls/parts/callTime", () => ({ firstName: (name: string) => name.split(" ")[0] }));
vi.mock("../../shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    session: { user: { id: "me", name: "Asha Verma" } },
    work: { people: [{ id: "a", name: "Aditi Rao" }, { id: "n", name: "Neha Kapoor" }] },
  }),
}));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ title, subtitle, onBack, strip, children }: any) =>
    createElement("main", {}, title, createElement("p", {}, subtitle), createElement("button", { onClick: onBack }, "Back"), children, strip),
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("expo-camera", () => ({ CameraView: () => createElement("video") }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
    AppState: {
      addEventListener: (_type: string, listener: (state: string) => void) => {
        env.comeBack = listener;
        return { remove() {} };
      },
    },
    Linking: { openSettings: env.openSettings },
    Keyboard: { dismiss: () => {}, isVisible: () => false, metrics: () => undefined, addListener: () => ({ remove() {} }) },
  };
});

const fine = { ok: true, blocking: "", audioOnly: false, warning: "" };
const ready = () => ({
  camera: true, setCamera: vi.fn(), setMuted: vi.fn(), check: fine, checking: false, testAgain: vi.fn(),
  lobby: { lobby: { lobbyMode: "guests" } }, accessError: "", retry: vi.fn(), direct: false, waiting: false, longWait: false,
  turnedAway: undefined, retryIn: 0, limited: false, ended: "", closing: false, handoff: false, inCall: false,
  leaveOtherCall: vi.fn(), notice: "", busy: false, join: vi.fn(), stopWaiting: vi.fn(async () => {}), close: vi.fn(),
  consent: { view: null, answer: vi.fn() },
});

let root: Root;
let host: HTMLElement;
const show = async (join: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => {
  env.join = { ...ready(), ...join };
  await act(async () =>
    root.render(
      <JoinMeetingScreen
        company="co"
        meetingId="m"
        occurrenceId="o"
        conversationId="room"
        title="Drawings"
        startAt="2026-12-24T11:00:00Z"
        zone="Asia/Kolkata"
        oneToOne={false}
        hostName="Rohan Mehta"
        callId="c1"
        onJoined={vi.fn()}
        onClose={vi.fn()}
        {...more}
      />,
    ),
  );
};
const find = (label: string) =>
  [...host.querySelectorAll<HTMLElement>("button, [role=button], [role=switch]")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent)?.startsWith(label),
  );
const tap = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.textContent}`);
    button.click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T10:55:00Z") });
  vi.clearAllMocks();
  env.facts = null;
  env.preview = { step: "off", level: 0, heard: false, problem: "", start: vi.fn(), release: vi.fn(async () => true) };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("shows the own picture, who is here, and joins", async () => {
  env.facts = {
    live: true,
    participants: [
      { userId: "me", state: "media_active" },
      { userId: "a", state: "media_active" },
      { userId: "n", state: "left" },
    ],
  };
  await show();
  expect(host.textContent).toContain("Group meeting, starts at 4:30 pm");
  expect(host.textContent).toContain("This is how you look");
  expect(host.querySelector("video")).toBeTruthy();
  expect(host.textContent).toContain("Aditi is already here.");
  await tap("Join now");
  expect(env.join.join).toHaveBeenCalledWith({ noMicrophone: false });
});

it("says one to one, and has no camera in an audio meeting", async () => {
  await show({ camera: false }, { oneToOne: true, roomKind: "audio" });
  expect(host.textContent).toContain("One to one, starts at 4:30 pm");
  expect(find("Camera")).toBeUndefined();
  expect(host.querySelector("video")).toBeNull();
});

it("says We can hear you only after a real sound", async () => {
  await show();
  expect(host.textContent).not.toContain("We can hear you");
  env.preview = { ...env.preview, heard: true };
  await show();
  expect(host.textContent).toContain("We can hear you");
});

it("names a blocked microphone, opens the settings, tests again on return, and joins without it", async () => {
  await show({ check: { ...fine, ok: false, blocking: "Off", microphone: "blocked", audioOnly: true, camera: "blocked" } });
  expect(host.textContent).toContain("The microphone is off for this app");
  expect(host.textContent).toContain("The phone does not allow the camera");
  expect(host.querySelector("video")).toBeNull();
  await tap("Open Settings");
  expect(env.openSettings).toHaveBeenCalledTimes(1);
  await act(async () => env.comeBack("active"));
  expect(env.join.testAgain).toHaveBeenCalledTimes(1);
  await tap("Join without microphone");
  expect(env.join.join).toHaveBeenCalledWith({ noMicrophone: true });
});

it("waits in the place of the picture", async () => {
  await show({ waiting: true });
  expect(host.textContent).toContain("Waiting for Rohan to let you in");
  expect(host.querySelector("video")).toBeNull();
  await tap("Stop waiting");
  expect(env.join.stopWaiting).toHaveBeenCalled();
});

it("tells the time until the person may ask again", async () => {
  await show({ turnedAway: "rejected", retryIn: 23 });
  expect(host.textContent).toContain("The host did not let you in");
  expect(host.textContent).toContain("You can ask again in 25 seconds.");
  await show({ turnedAway: "rejected" });
  expect(host.textContent).not.toContain("seconds");
  await tap("Ask again");
  expect(env.join.join).toHaveBeenCalled();
});

it("has no button after five requests", async () => {
  await show({ turnedAway: "rejected", limited: true });
  expect(host.textContent).toContain("You asked five times.");
  expect(find("Ask again")).toBeUndefined();
});

it("offers to leave the other call, or to move the call here", async () => {
  await show({ inCall: true });
  await tap("Leave the other call");
  expect(env.join.leaveOtherCall).toHaveBeenCalled();
  await show({ handoff: true, direct: true });
  vi.setSystemTime(Date.now() + 1000); // a button in the same place ignores a tap that comes at once
  await tap("Move here");
  expect(env.join.join).toHaveBeenCalledWith({ via: "handoff" });
});

it("says why joining is over", async () => {
  await show({ ended: "This meeting has ended." });
  expect(host.textContent).toContain("You cannot join");
  expect(host.textContent).toContain("This meeting has ended.");
  expect(find("Join")).toBeUndefined();
  expect(find("Microphone")).toBeUndefined();
});
