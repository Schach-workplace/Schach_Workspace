// @vitest-environment happy-dom
// The app says what others see before the screen is shown, and offers only what the server can do.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PersonRow } from "./meetingPeople";
import { PresentQuestion } from "./PresentQuestion";
import { EVERYTHING_IS_SEEN, WhoPresentsSheet, type WhoPresentsSheetProps } from "./WhoPresentsSheet";

vi.mock("../../../ui/Message", () => ({ MessageLayer: () => null }));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
      visible ? createElement("section", { role: "dialog" }, children) : null,
    Platform: { ...web.Platform, OS: "android" },
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
  };
});

const rohan = { key: "m:rohan", id: "rohan", name: "Rohan Verma", you: false, userId: "rohan" } as PersonRow;
const props = (more: Partial<WhoPresentsSheetProps> = {}): WhoPresentsSheetProps => ({
  open: true,
  onClose: vi.fn(),
  onMyScreen: vi.fn(),
  people: [],
  onAsk: vi.fn(),
  asking: "",
  ...more,
});
let root: Root;
let host: HTMLElement;
const draw = (node: ReactNode) => act(async () => root.render(node));
const press = (words: string) =>
  act(async () => {
    const one = [...host.querySelectorAll<HTMLElement>('[role="button"]')].find((button) => button.textContent === words);
    if (!one) throw new Error(`No button ${words}`);
    one.click();
  });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

it("says what others see beside My screen, and never offers a file", async () => {
  const given = props();
  await draw(<WhoPresentsSheet {...given} />);
  expect(host.textContent).toContain(EVERYTHING_IS_SEEN);
  expect(host.textContent).not.toMatch(/file|Ask/);
  await press("My screen");
  expect(given.onMyScreen).toHaveBeenCalledOnce();
});

it("lets a host ask somebody, and shows why it was refused", async () => {
  const given = props({ people: [rohan], error: "You just asked this person. Wait a moment before you ask again." });
  await draw(<WhoPresentsSheet {...given} />);
  await press("Ask");
  expect(given.onAsk).toHaveBeenCalledWith(rohan);
  expect(host.textContent).toContain("You just asked this person.");
});

it("asks before my screen takes the place of another one", async () => {
  const onPresent = vi.fn();
  const onClose = vi.fn();
  await draw(<PresentQuestion why="instead" presenter="Rohan Verma" onPresent={onPresent} onClose={onClose} />);
  expect(host.textContent).toContain("The screen of Rohan Verma goes away.");
  expect(host.textContent).toContain(EVERYTHING_IS_SEEN);
  await press("Not now");
  expect(onClose).toHaveBeenCalledOnce();
  await press("Present");
  expect(onPresent).toHaveBeenCalledOnce();
});

it("tells the person that the host asks", async () => {
  await draw(<PresentQuestion why="asked" presenter="" onPresent={vi.fn()} onClose={vi.fn()} />);
  expect(host.textContent).toContain("The host asks you to present");
  expect(host.textContent).not.toContain("goes away");
});
