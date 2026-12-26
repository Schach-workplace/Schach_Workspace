// @vitest-environment happy-dom
import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AppModal } from "./AppModal";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const env = vi.hoisted(() => ({ passes: [] as boolean[], open: 0 }));
vi.mock("react-native", () => ({
  Modal: function Modal({ visible, children }: { visible: boolean; children: ReactNode }) {
    env.passes.push(visible);
    return visible ? <Window>{children}</Window> : null;
  },
}));
function Window({ children }: { children: ReactNode }) {
  useEffect(() => {
    env.open++;
    return () => void env.open--;
  }, []);
  return children;
}

it("opens the window only after the first build is final, and closes it", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<AppModal>words</AppModal>));
  // The first build can be thrown away: it must not hold a window
  expect(env.passes).toEqual([false, true]);
  expect(host.textContent).toBe("words");

  await act(async () => root.render(<AppModal visible={false}>words</AppModal>));
  expect(env.open).toBe(0);
  env.passes.length = 0;
  await act(async () => root.render(<AppModal visible>words</AppModal>));
  expect(env.passes).toEqual([false, true]);
  await act(async () => root.unmount());
  expect(env.open).toBe(0);
});
