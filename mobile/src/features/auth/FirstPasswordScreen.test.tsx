// @vitest-environment happy-dom
// C-AUTH-03: the password is sent once, the app opens after the check, and Sign out asks first.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FirstPasswordScreen } from "./FirstPasswordScreen";
import { passwordTexts } from "./passwordRules";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../more/SignOutSheet", () => ({
  SignOutSheet: ({ open }: { open: boolean }) => (open ? createElement("aside") : null),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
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
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: {
      isVisible: () => false,
      metrics: () => undefined,
      addListener: () => ({ remove() {} }),
      dismiss: () => {},
    },
  };
});

const onSaved = vi.fn(async () => {});
let root: Root;
let host: HTMLElement;
let now = 0;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000)); // no press is a double tap
  env.request.mockReset().mockResolvedValue({ ok: true });
  onSaved.mockReset().mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<FirstPasswordScreen onSaved={onSaved} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const field = (name: string) => host.querySelector<HTMLInputElement>(`[data-testid="first-password-${name}"]`)!;
const fill = async (...values: string[]) => {
  for (const [index, name] of ["current", "new", "repeat"].entries())
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), values[index]);
      field(name).dispatchEvent(new Event("input", { bubbles: true }));
    });
};
const press = (label: string) =>
  act(async () => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());

it("has no way back, sends the password once and opens the app after the check", async () => {
  expect(host.textContent).toContain("Choose your password");
  expect(host.querySelector('[aria-label^="Back"]')).toBeNull();
  await fill("temporary", "long-enough", "long-enough");
  await press("Save password");
  expect(env.request.mock.calls).toEqual([
    ["/auth/password", "POST", { currentPassword: "temporary", newPassword: "long-enough" }],
  ]);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it("checks again and never sends the password twice when only the check failed", async () => {
  onSaved.mockRejectedValueOnce(Object.assign(new Error("No answer."), { code: "network" }));
  await fill("temporary", "long-enough", "long-enough");
  await press("Save password");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("We cannot reach Workplace.");
  expect(host.querySelector("input")).toBeNull();
  await press("Check again");
  expect(env.request).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledTimes(2);
});

it("marks what is missing, moves there and sends nothing", async () => {
  await press("Save password");
  expect(field("current").getAttribute("aria-label")).toContain(passwordTexts.noTemporary);
  expect(field("new").getAttribute("aria-label")).toContain(passwordTexts.tooShort);
  expect(document.activeElement).toBe(field("current"));
  expect(env.request).not.toHaveBeenCalled();
});

it("asks before it signs out", async () => {
  expect(host.querySelector("aside")).toBeNull();
  await press("Sign out");
  expect(host.querySelector("aside")).not.toBeNull();
});
