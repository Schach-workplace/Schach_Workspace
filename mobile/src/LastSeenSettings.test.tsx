// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import LastSeenSettings from "./LastSeenSettings";

vi.mock("./ConnectUI", () => ({ ui: {} }));

let root: Root | null = null;
let host: HTMLElement;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});

it("shows last seen as always on without a preference control", async () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(createElement(LastSeenSettings));
  });
  expect(host.textContent).toContain("Last seen");
  expect(host.textContent).toContain("Always on. While you are offline");
  expect(host.textContent).toContain("people in this company can see when you were last online");
  expect(host.querySelector("button, input, [role=switch], [role=checkbox]")).toBeNull();
});
