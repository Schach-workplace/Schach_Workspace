// @vitest-environment happy-dom
// C-SHELL-04 (M2-T05.5): the page when nothing is saved and there is no internet.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Platform } from "react-native";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NeedsInternet } from "./NeedsInternet";

const env = vi.hoisted(() => ({ openNetworkSettings: vi.fn(async () => {}) }));
vi.mock("./useConnection", () => ({ openNetworkSettings: env.openNetworkSettings }));
// Every icon becomes <i data-icon="its name">
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});

const { OS } = Platform;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(Platform, { OS: "android" });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  Object.assign(Platform, { OS });
  env.openNetworkSettings.mockClear();
});

const button = (words: string) =>
  [...container.querySelectorAll<HTMLElement>("[role=button], button")].find((b) => b.textContent?.includes(words));
const press = (words: string) => act(async () => button(words)?.click());

it("says that nothing is saved, and offers Try again and the phone settings", async () => {
  const onRetry = vi.fn();
  await act(async () => root.render(<NeedsInternet title="KPIs need internet" onRetry={onRetry} />));
  expect(container.textContent).toContain("KPIs need internet");
  expect(container.textContent).toContain("Nothing is saved on this phone yet.");
  await press("Try again");
  expect(onRetry).toHaveBeenCalledOnce();
  await press("Open phone settings");
  expect(env.openNetworkSettings).toHaveBeenCalledOnce();
});

it("has no settings button on an iPhone, which opens only the settings of the app", async () => {
  Object.assign(Platform, { OS: "ios" });
  await act(async () => root.render(<NeedsInternet title="KPIs need internet" onRetry={() => {}} />));
  expect(button("Try again")).toBeDefined();
  expect(button("Open phone settings")).toBeUndefined();
});

it("says that the access was not checked, not that nothing is saved", async () => {
  const onRetry = vi.fn();
  await act(async () => root.render(<NeedsInternet title="Home needs internet" reason="accessUnknown" onRetry={onRetry} />));
  expect(container.textContent).toContain("We could not check your access");
  expect(container.textContent).not.toContain("Nothing is saved");
  await press("Try again");
  expect(onRetry).toHaveBeenCalledOnce();
});
