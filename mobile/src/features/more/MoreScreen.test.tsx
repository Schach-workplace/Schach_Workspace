// @vitest-environment happy-dom
// C-ACCT-01: More without company data and with nothing found, its sheets and large text.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MoreScreen } from "./MoreScreen";

const env = vi.hoisted(() => ({
  w: {} as any,
  push: vi.fn(),
  dismissTo: vi.fn(),
  retry: vi.fn(async () => {}),
  fontScale: 1,
  width: 390,
}));
vi.mock("expo-router", () => ({
  router: { push: env.push, dismissTo: env.dismissTo },
  useIsFocused: () => true,
}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/useConnection", () => ({ useConnection: () => ({ strip: null, retry: env.retry }) }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ page, children }: { page: string; children?: ReactNode }) =>
    createElement("main", { "data-frame": page }, children),
}));
vi.mock("../../ui/Screen", () => ({
  Screen: ({ topBar, children }: { topBar: any; children?: ReactNode }) =>
    createElement(
      "main",
      { "data-frame": "without company" },
      createElement("button", { "aria-label": topBar.backLabel, onClick: topBar.onBack }),
      createElement("p", {}, topBar.company?.name),
      children,
    ),
}));
vi.mock("../shell/SwitchCompanySheet", () => ({
  SwitchCompanySheet: ({ open }: { open: boolean }) => (open ? createElement("section", {}, "Companies") : null),
}));
vi.mock("./SignOutSheet", () => ({
  SignOutSheet: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? createElement("button", { "aria-label": "Stay signed in", onClick: onClose }) : null,
}));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    useWindowDimensions: () => ({ width: env.width, height: 844, scale: 1, fontScale: env.fontScale }),
  };
});

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  Object.assign(env, { fontScale: 1, width: 390 });
  env.w = {
    company: "c",
    policyEpoch: 1,
    foreground: true,
    session: { user: { id: "me" }, companies: [{ id: "c", name: "First Works" }, { id: "d", name: "Second Works" }] },
    work: { me: { role: "founder" } },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const show = () => act(async () => root.render(<MoreScreen />));
const find = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const press = (label: string) =>
  act(async () => {
    const button = find(label);
    if (!button) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
    button.click();
  });
const field = () => find("Find a page") as HTMLInputElement;
const search = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
const tiles = () => [...host.querySelectorAll('[data-testid^="module-"]')].map((one) => one.getAttribute("aria-label"));
const headers = () => [...host.querySelectorAll('[role="heading"], h1, h2')].map((one) => one.textContent);
const frame = () => host.querySelector("main")?.getAttribute("data-frame");

describe("with company data", () => {
  it("shows three sections of tiles and one named search field", async () => {
    await show();
    expect(frame()).toBe("/more");
    expect(headers()).toEqual(["My work", "Company", "Settings"]);
    expect(field().getAttribute("data-testid")).toBe("more-module-search");
    expect(find("Clear search")).toBeNull();
  });

  it("says that nothing was found, and shows all again after Clear search", async () => {
    await show();
    const all = tiles();
    await search("no-such-page");
    expect(tiles()).toEqual([]);
    expect(headers()).toEqual(["No page found"]);
    await press("Clear search");
    expect(field().value).toBe("");
    expect(tiles()).toEqual(all);
  });

  it("opens the sheets for Switch company and Sign out, and no page", async () => {
    await show();
    await press("Switch company");
    expect(host.textContent).toContain("Companies");
    await press("Sign out");
    expect(host.textContent).not.toContain("Companies");
    await press("Stay signed in");
    expect(find("Stay signed in")).toBeNull();
    expect(env.push).not.toHaveBeenCalled();
  });

  it.each([
    [390, 1, 2],
    [360, 1, 2],
    [360, 1.3, 1],
    [390, 2, 1],
  ])("on %s wide with text %s puts %s tiles in a line", async (width, fontScale, perLine) => {
    Object.assign(env, { width, fontScale });
    await show();
    const line = find("My tasks")!.parentElement!;
    expect(line.querySelectorAll('[data-testid^="module-"]')).toHaveLength(perLine);
  });
});

describe("without company data", () => {
  it.each([
    ["the access is not checked", { foreground: false }],
    ["there is no data", { work: null }],
  ])("shows only Settings and a clear text when %s", async (_why, change) => {
    Object.assign(env.w, change);
    await show();
    expect(frame()).toBe("without company");
    expect(host.textContent).toContain("First Works");
    expect(host.textContent).toContain("The pages of your company show here after your access is checked.");
    expect(headers()).toEqual(["Settings"]);
    expect(tiles()).toEqual(["My account", "Notifications", "Help", "Switch company", "AI history", "Sign out"]);
    await press("Try again. Check your access");
    expect(env.retry).toHaveBeenCalledTimes(1);
    await press("Back to Home");
    expect(env.dismissTo).toHaveBeenCalledWith("/(tabs)/home");
  });

  it("can still sign out, and finds no page of the company", async () => {
    env.w.foreground = false;
    await show();
    await press("Sign out");
    expect(find("Stay signed in")).not.toBeNull();
    await search("finance");
    expect(headers()).toEqual(["No page found"]);
  });

  it("keeps the search text when the data comes", async () => {
    env.w.foreground = false;
    await show();
    await search("people");
    env.w = { ...env.w, foreground: true };
    await show();
    expect(field().value).toBe("people");
    expect(tiles()).toEqual(["People"]);
  });
});
