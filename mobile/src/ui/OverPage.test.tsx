// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BasePage, OverPage, OverPages } from "./OverPage";

vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  View: ({ children, importantForAccessibility }: { children: ReactNode; importantForAccessibility?: string }) => (
    <div data-hidden={importantForAccessibility === "no-hide-descendants"}>{children}</div>
  ),
}));

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

const show = (...open: string[]) =>
  act(() =>
    root.render(
      <OverPages>
        <BasePage>chat</BasePage>
        {["details", "photo"].map((name) => (open.includes(name) ? <OverPage key={name}>{name}</OverPage> : null))}
      </OverPages>,
    ),
  );
/** What a screen reader on Android finds. */
const heard = () => [...host.querySelectorAll('[data-hidden="false"]')].map((part) => part.textContent);

it("lets a screen reader hear only the top page, and the one beneath again after it closes", () => {
  show();
  expect(heard()).toEqual(["chat"]);
  show("details");
  expect(heard()).toEqual(["details"]);
  show("details", "photo");
  expect(heard()).toEqual(["photo"]);
  show("details");
  expect(heard()).toEqual(["details"]);
  show();
  expect(heard()).toEqual(["chat"]);
});

it("works without the frame around it", () => {
  act(() => root.render(<OverPage>alone</OverPage>));
  expect(heard()).toEqual(["alone"]);
});
