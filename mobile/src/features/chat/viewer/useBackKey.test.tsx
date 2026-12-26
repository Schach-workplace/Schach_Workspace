// @vitest-environment happy-dom
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useBackKey } from "./useBackKey";

const env = vi.hoisted(() => ({ keys: [] as (() => boolean)[], inFront: true }));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  BackHandler: {
    addEventListener: (_: string, listener: () => boolean) => {
      env.keys.push(listener);
      return { remove: () => env.keys.splice(env.keys.indexOf(listener), 1) };
    },
  },
}));
// As expo-router does it: the effect lives only while the page is in front
vi.mock("expo-router", () => ({
  useFocusEffect: (fn: () => () => void) => useEffect(() => (env.inFront ? fn() : undefined), [fn, env.inFront]),
}));

it("listens to the back key only while its page is in front", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const close = vi.fn();
  function Page() {
    useBackKey(close);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Page />));
  expect(env.keys[0]()).toBe(true);
  expect(close).toHaveBeenCalledTimes(1);

  // A task was opened from the page: the key belongs to the task
  env.inFront = false;
  await act(async () => root.render(<Page />));
  expect(env.keys).toHaveLength(0);

  env.inFront = true;
  await act(async () => root.render(<Page />));
  expect(env.keys).toHaveLength(1);
  await act(async () => root.unmount());
  expect(env.keys).toHaveLength(0);
});
