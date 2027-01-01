// @vitest-environment happy-dom
// C-CHAT-22 (M7-T14): the page explains, and offers nothing to choose.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LastSeenScreen } from "./LastSeenScreen";

vi.mock("../../shell/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    company: "c",
    session: { user: { id: "u", name: "Test Person" }, companies: [{ id: "c", name: "Test Company" }] },
  }),
}));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ title, children }: { title: string; children: ReactNode }) =>
    createElement("main", { "aria-label": title }, children),
}));
vi.mock("../../../ui/useMotion", () => ({
  useTextSize: () => ({ large: false }),
  useReduceMotion: () => true,
}));
vi.mock("../../../ui/icons", () => ({
  icons: new Proxy({}, { get: () => () => createElement("i") }),
}));
vi.mock("react-native", async () => vi.importActual("react-native-web"));

let root: Root;
let host: HTMLElement;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<LastSeenScreen />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("says that everyone in the company sees last seen and online", () => {
  const words = host.textContent ?? "";
  expect(words).toContain("All people in Test Company");
  expect(words).toContain("Last seen and online are always on for everyone in your company.");
  expect(words).toContain("Everyone sees when you are online");
});

it("has no choice and no switch", () => {
  expect(host.querySelector('[role="radio"],[role="switch"],[role="checkbox"],[role="button"],button,input')).toBeNull();
});

it("shows the person's own name, online and away", () => {
  const words = host.textContent ?? "";
  expect(words).toMatch(/When you are here.*Test.*Online/);
  expect(words).toMatch(/When you are away.*Test.*Last seen today at \d{1,2}:\d{2} [ap]m/);
});
