// @vitest-environment happy-dom
// C-CALL-10: the small window of a call. Corners, state words, the action of the screen reader, and the orange line.
import { act, createElement, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Corner } from "../../../calls/stage/miniPlayerCorner";
import { size } from "../../../ui/theme";
import { CallMini, type CallMiniProps } from "./CallMini";
import { CallReturnLine } from "./CallReturnLine";
import { miniState, type MiniStateInput } from "./miniState";

const TOP = 24;
const BOTTOM = 34;
type Opener = { testID?: string; onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void };
const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  room: {} as Record<string, any>,
  media: {} as Record<string, unknown>,
  facts: null as unknown,
  opener: null as unknown,
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  return { useFocusEffect: (effect: () => () => void) => useEffect(effect, [effect]) };
});
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../engine/callRoomContext", () => ({ useCallRoom: () => env.room }));
vi.mock("../engine/useCallMedia", () => ({ useCallMedia: () => env.media }));
vi.mock("../engine/useCallFacts", () => ({ useCallFacts: () => ({ facts: env.facts, gone: false }) }));
vi.mock("./MiniPicture", () => ({ MiniPicture: () => createElement("p", {}, "Picture") }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }) }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    // The browser has no actions of a screen reader: the test calls them itself
    Pressable: (props: Opener) => {
      if (props.testID === "call-mini-open") env.opener = props;
      return createElement(web.Pressable as ComponentType<Opener>, props);
    },
  };
});
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const setMinimized = vi.fn();
const setCorner = vi.fn();
const onLeave = vi.fn();
const onOpen = vi.fn();
const toggleMicrophone = vi.fn();
const stop = vi.fn();
const quiet = { banner: null, state: { status: "idle" }, controller: { stop } } as unknown as CallMiniProps["share"];
let root: Root;
let host: HTMLElement;

const show = (share = quiet, chat = false) =>
  act(async () =>
    root.render(
      <>
        {chat ? <CallReturnLine callId="call" name="Aditi" video={false} onOpen={onOpen} /> : null}
        <CallMini share={share} onLeave={onLeave} />
      </>,
    ),
  );
const card = () => host.querySelector<HTMLElement>('[data-testid="call-mini"]');
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label^="${label}"]`);
const press = (label: string) => act(async () => find(label)!.click());

beforeEach(() => {
  vi.clearAllMocks();
  env.w = { foreground: true, onScreen: true, conversations: [{ id: "r", kind: "dm" }] };
  env.media = { microphoneOn: true, problem: "", toggleMicrophone };
  env.facts = { word: "", answeredAt: Date.now() - 252_000 };
  env.room = {
    connection: { call: { id: "call", kind: "audio", conversationId: "r" } }, company: "c", name: "Aditi Rao",
    video: false, session: false, listening: false, publish: undefined, connected: true, reconnecting: false,
    error: "", deviceNotice: "", media: { notice: "" }, interruption: { notice: "", cameraPaused: false },
    window: { corner: "top-right" as Corner, setCorner, setMinimized },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it.each<Corner>(["top-left", "top-right", "bottom-left", "bottom-right"])("stays clear of the bars in the corner %s", async (corner) => {
  env.room.window.corner = corner;
  await show();
  const { top, bottom, left, right } = card()!.style;
  if (corner.startsWith("top")) expect(parseFloat(top)).toBeGreaterThanOrEqual(TOP + size.topBar);
  // Also over the floating button of a list
  else expect(parseFloat(bottom)).toBeGreaterThanOrEqual(BOTTOM + size.tabBar + size.floating);
  expect([left !== "", right !== ""]).toEqual(corner.endsWith("left") ? [true, false] : [false, true]);
});

it("shows who and how long, and opens the call", async () => {
  await show();
  expect(host.textContent).toContain("Aditi Rao");
  expect(host.textContent).toMatch(/4:1[23]/);
  await press("Open the call with Aditi Rao");
  expect(setMinimized).toHaveBeenCalledExactlyOnceWith(false);
});

it("moves to the next corner for a screen reader", async () => {
  await show();
  const act_ = (actionName: string) => (env.opener as Opener).onAccessibilityAction!({ nativeEvent: { actionName } });
  act_("move");
  expect(setCorner.mock.calls[0][0]("top-right")).toBe("bottom-right");
  expect(setMinimized).not.toHaveBeenCalled();
  act_("activate");
  expect(setMinimized).toHaveBeenCalledOnce();
});

it("has the microphone and End; in a group it says Leave", async () => {
  await show();
  await press("Mic on. Turn microphone off");
  expect(toggleMicrophone).toHaveBeenCalledOnce();
  await press("End call");
  expect(onLeave).toHaveBeenCalledOnce();
  env.w = { ...env.w, conversations: [{ id: "r", kind: "group" }] };
  await show();
  expect(host.textContent).toContain("Leave");
});

it("has no microphone for a person who only listens", async () => {
  env.room.listening = true;
  await show();
  expect(find("Mic")).toBeNull();
});

it("shows the picture, the paused camera and that I present", async () => {
  Object.assign(env.room, { video: true, interruption: { notice: "", cameraPaused: true } });
  await show({ ...quiet, banner: { text: "", stopLabel: "" } } as CallMiniProps["share"]);
  expect(host.textContent).toContain("Picture");
  expect(host.textContent).toContain("Camera is paused");
  expect(host.textContent).toContain("You are presenting");
  await press("Stop. Stop presenting");
  expect(stop).toHaveBeenCalledOnce();
});

it("gives way to the orange line in the chat of the call, and Return opens the call", async () => {
  await show(quiet, true);
  expect(card()).toBeNull();
  await press("Return, Call with Aditi, You are still in this call");
  expect(setMinimized).toHaveBeenCalledExactlyOnceWith(false);
  expect(onOpen).not.toHaveBeenCalled();
  await show();
  expect(card()).not.toBeNull();
});

describe("the words", () => {
  const call: MiniStateInput = {
    connected: true, reconnecting: false, session: false, error: "", deviceNotice: "", media: { notice: "" },
    interruption: { notice: "", cameraPaused: false }, word: "", clock: "4:12", problem: "",
  };
  it.each<[string, Partial<MiniStateInput>, string]>([
    ["talking", {}, "4:12"],
    ["time not known", { clock: "" }, "Connected"],
    ["ringing", { word: "ringing", clock: "" }, "Ringing…"],
    ["a room rings nobody", { word: "ringing", session: true, clock: "" }, "Connected"],
    ["connecting", { connected: false, clock: "" }, "Connecting…"],
    ["weak network", { reconnecting: true, connected: false }, "Weak network. Connecting again…"],
    ["a phone call", { interruption: { notice: "Paused by a phone call.", cameraPaused: false } }, "Paused by a phone call."],
    ["a failed tap", { problem: "Could not change the microphone." }, "Could not change the microphone."],
  ])("%s", (_name, change, words) => {
    expect(miniState({ ...call, ...change }).text).toBe(words);
  });
  it("does not read the time aloud every second", () => {
    expect(miniState(call).told).toBe(false);
  });
});
