// @vitest-environment happy-dom
// C-CALL-14, second half: the microphone is open only while the button is pressed.
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePushToTalk } from "../../../pushToTalk";
import { HoldToTalk } from "./HoldToTalk";

type Hold = { onPressIn: () => void; onPressOut: () => void; accessibilityLabel: string; children: ReactNode };
const env = vi.hoisted(() => ({ button: null as unknown, app: [] as ((state: string) => void)[] }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    // The browser has no finger that holds: the test presses and lets go itself
    Pressable: (props: Hold) => {
      env.button = props;
      return createElement("button", { "aria-label": props.accessibilityLabel }, props.children);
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

const setMicrophoneEnabled = vi.fn(async (_on: boolean) => {});
const microphone = { setMicrophoneEnabled };
const appState = {
  addEventListener: (_type: "change", listener: (state: string) => void) => {
    env.app.push(listener);
    return { remove: () => void env.app.splice(env.app.indexOf(listener), 1) };
  },
};
function Call({ hidden }: { hidden: boolean }) {
  const talk = usePushToTalk(microphone, true, appState);
  useEffect(() => void talk?.setEnabled(true), [talk]);
  return talk?.enabled && !hidden ? <HoldToTalk talk={talk} /> : null;
}

let root: Root;
let host: HTMLElement;
const show = (hidden = false) => act(async () => root.render(<Call hidden={hidden} />));
const press = () => act(async () => (env.button as Hold).onPressIn());
const letGo = () => act(async () => (env.button as Hold).onPressOut());
const open = () => setMicrophoneEnabled.mock.lastCall![0];

beforeEach(async () => {
  vi.clearAllMocks();
  env.app = [];
  host = document.createElement("div");
  root = createRoot(host);
  await show();
});
afterEach(() => act(async () => root.unmount()));

it("opens the microphone while it is pressed, and closes it when the finger lets go", async () => {
  expect(open()).toBe(false);
  expect(host.textContent).toContain("Hold to talk");
  await press();
  expect(open()).toBe(true);
  expect(host.textContent).toContain("Talking");
  await letGo();
  expect(open()).toBe(false);
  expect(host.textContent).toContain("Hold to talk");
});

it("closes the microphone when the app goes to the background", async () => {
  await press();
  await act(async () => [...env.app].forEach((tell) => tell("background")));
  expect(open()).toBe(false);
});

it("closes the microphone when the button goes away under the finger", async () => {
  await press();
  await show(true);
  expect(open()).toBe(false);
});
