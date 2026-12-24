// @vitest-environment happy-dom
// The shared screen: Stop for me; zoom, full screen and Present instead for the others.
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PresentingLayer } from "./PresentingLayer";
import { nextZoom } from "./ZoomArea";

vi.mock("@livekit/react-native", () => ({
  VideoTrack: () => createElement("video"),
  isTrackReference: () => true,
}));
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
    AccessibilityInfo: { addEventListener: () => ({ remove() {} }), isReduceMotionEnabled: async () => true },
  };
});

type Props = ComponentProps<typeof PresentingLayer>;
const track = { publication: { trackSid: "t1", track: {} } } as unknown as NonNullable<Props["presenter"]>["trackRef"];
const props = (more: Partial<Props> = {}): Props => ({
  presenter: { name: "Ananya Iyer", trackRef: track },
  watchers: 3,
  onStop: vi.fn(),
  stopping: false,
  full: false,
  onFull: vi.fn(),
  ...more,
});
let root: Root;
let host: HTMLElement;
const draw = (given: Props) => act(async () => root.render(<PresentingLayer {...given} />));
const one = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(async () => one(id)?.click());

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

it("tells me to how many people I present, with Stop", async () => {
  const given = props({ presenter: null });
  await draw(given);
  expect(host.textContent).toContain("You are presenting to 3 people");
  expect(one("meeting-zoom-in")).toBeNull();
  await press("meeting-stop-presenting");
  expect(given.onStop).toHaveBeenCalledOnce();
  await draw({ ...given, watchers: 1 });
  expect(host.textContent).toContain("You are presenting to 1 person");
});

it("shows the screen of the other person and opens it in full", async () => {
  const given = props();
  await draw(given);
  expect(host.textContent).toContain("Ananya is presenting");
  expect(host.querySelector("video")).not.toBeNull();
  await press("meeting-full");
  expect(given.onFull).toHaveBeenCalledWith(true);
  await draw({ ...given, full: true });
  expect(one("meeting-zoom-in")).toBeNull();
  await press("meeting-leave-full-screen");
  expect(given.onFull).toHaveBeenLastCalledWith(false);
});

it("offers Present instead only when it was given", async () => {
  await draw(props());
  expect(one("meeting-present-instead")).toBeNull();
  const onPresentInstead = vi.fn();
  await draw(props({ onPresentInstead }));
  await press("meeting-present-instead");
  expect(onPresentInstead).toHaveBeenCalledOnce();
});

it("says that the picture is on its way instead of a black field", async () => {
  await draw(props({ presenter: { name: "Ananya Iyer" } }));
  expect(host.textContent).toContain("The screen is coming…");
});

it("zooms between one and four times", () => {
  expect([nextZoom(1, 1), nextZoom(4, 1), nextZoom(1, -1), nextZoom(2.4, -1)]).toEqual([2, 4, 1, 1]);
});
