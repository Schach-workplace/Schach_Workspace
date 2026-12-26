// @vitest-environment happy-dom
// Phone finding 124: a link to a page that does not exist closed the whole app, also a running call.
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import UnknownAddress from "../../app/+not-found";
import { UnknownAddressTold } from "./unknownAddress";

const env = vi.hoisted(() => ({
  canGoBack: vi.fn(), back: vi.fn(), replace: vi.fn(), say: vi.fn(), workspace: { foreground: true },
}));
vi.mock("expo-router", () => ({ router: env }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("./WorkspaceProvider", () => ({ useWorkspace: () => env.workspace }));

let root: Root;
const show = (foreground: boolean, page = false) => {
  env.workspace = { foreground };
  act(() => root.render(<StrictMode>{page ? <UnknownAddress /> : null}<UnknownAddressTold /></StrictMode>));
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.clearAllMocks();
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it("goes back to the page before, once, and says why", () => {
  env.canGoBack.mockReturnValue(true);
  show(true);
  show(true, true);
  expect(env.back).toHaveBeenCalledTimes(1);
  expect(env.replace).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenCalledTimes(1);
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "This link has no page in the app" }));
});

it("opens Home when no page is behind it", () => {
  env.canGoBack.mockReturnValue(false);
  show(true, true);
  expect(env.replace).toHaveBeenCalledWith("/(tabs)/home");
  expect(env.back).not.toHaveBeenCalled();
});

it("waits until the access is checked: Android pauses the app when a link opens", () => {
  env.canGoBack.mockReturnValue(true);
  show(false, true);
  show(false);
  expect(env.say).not.toHaveBeenCalled();
  show(true);
  expect(env.say).toHaveBeenCalledTimes(1);
  show(false);
  show(true);
  expect(env.say).toHaveBeenCalledTimes(1);
});

it("says nothing when the check ends much later, for example after a sign-in", () => {
  env.canGoBack.mockReturnValue(true);
  show(false, true);
  show(false);
  vi.advanceTimersByTime(31_000);
  show(true);
  expect(env.say).not.toHaveBeenCalled();
});
