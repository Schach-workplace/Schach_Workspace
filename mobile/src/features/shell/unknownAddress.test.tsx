// @vitest-environment happy-dom
// Phone finding 124: a link to a page that does not exist closed the whole app, also a running call.
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import UnknownAddress from "../../app/+not-found";

const env = vi.hoisted(() => ({ canGoBack: vi.fn(), back: vi.fn(), replace: vi.fn(), say: vi.fn() }));
vi.mock("expo-router", () => ({ router: env }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));

const open = () => {
  const root = createRoot(document.createElement("div"));
  act(() =>
    root.render(
      <StrictMode>
        <UnknownAddress />
      </StrictMode>,
    ),
  );
  act(() => root.unmount());
};
beforeEach(() => vi.clearAllMocks());

it("goes back to the page before, once, and says why", () => {
  env.canGoBack.mockReturnValue(true);
  open();
  expect(env.back).toHaveBeenCalledTimes(1);
  expect(env.replace).not.toHaveBeenCalled();
  expect(env.say).toHaveBeenCalledTimes(1);
  expect(env.say).toHaveBeenCalledWith(expect.objectContaining({ title: "This link has no page in the app" }));
});

it("opens Home when no page is behind it", () => {
  env.canGoBack.mockReturnValue(false);
  open();
  expect(env.replace).toHaveBeenCalledWith("/(tabs)/home");
  expect(env.back).not.toHaveBeenCalled();
});
