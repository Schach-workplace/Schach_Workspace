// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TopBar } from "./TopBar";

const env = vi.hoisted(() => ({ large: false }));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  // The number of lines is not to be seen in this browser
  const Text = ({ numberOfLines, children }: { numberOfLines?: number; children: string }) => <p data-lines={numberOfLines}>{children}</p>;
  return { ...web, Text };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock("./useMotion", () => ({ useTextSize: () => ({ large: env.large, scale: env.large ? 2 : 1 }) }));
vi.mock("./icons", () => ({ icons: new Proxy({}, { get: () => () => null }) }));

it("gives a long title an end, also with large text, so that the page below stays on the screen", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const box = document.createElement("div");
  const root = createRoot(box);
  const lines = async (large: boolean) => {
    env.large = large;
    await act(async () => root.render(<TopBar key={String(large)} title={"Check every bolt ".repeat(12)} onBack={() => {}} />));
    return box.querySelector<HTMLElement>("p")!.dataset.lines;
  };
  expect(await lines(false)).toBe("2");
  expect(await lines(true)).toBe("4");
  await act(async () => root.unmount());
});
