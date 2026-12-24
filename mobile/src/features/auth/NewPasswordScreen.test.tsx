// @vitest-environment happy-dom
// The cases of E2E-AUTH-08 without a phone: a clear error at each field, and nothing is sent. Also an old link.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { NewPasswordScreen } from "./NewPasswordScreen";
import { passwordTexts } from "./passwordRules";
import { resetTexts } from "./usePasswordReset";

const env = vi.hoisted(() => ({ publicRequest: vi.fn() }));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-router", () => ({ useLocalSearchParams: () => ({}) }));
vi.mock("expo-network", () => ({ getNetworkStateAsync: async () => ({ isConnected: true }) }));
vi.mock("../../client", async (original) => ({
  ...(await original<typeof import("../../client")>()),
  client: { endpoint: "", publicRequest: env.publicRequest },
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
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: {
      isVisible: () => false,
      metrics: () => undefined,
      addListener: () => ({ remove() {} }),
      dismiss: () => {},
    },
  };
});

const server = "https://work.example.test";
const token = "ab".repeat(32);
const link = `${server}/#/reset-password?token=${token}`;
const onSignIn = vi.fn();
let root: Root;
let host: HTMLElement;
let now = 0;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000)); // no press is a double tap
  env.publicRequest.mockReset().mockResolvedValue({ ok: true });
  onSignIn.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const open = (initialLink?: string) =>
  act(async () => root.render(<NewPasswordScreen server={server} initialLink={initialLink} onSignIn={onSignIn} />));
const field = (name: string) => host.querySelector<HTMLInputElement>(`[data-testid="new-password-${name}"]`)!;
const type = (name: string, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
    field(name).dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (label: string) =>
  act(async () => {
    host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click();
    await vi.dynamicImportSettled();
  });
const spoken = (name: string) => field(name).getAttribute("aria-label");

it("marks a wrong link and two different passwords, and sends nothing", async () => {
  await open();
  await type("link", "https://example.test/not-a-reset-link");
  await type("new", "long-enough");
  await type("repeat", "other-words");
  await press("Save password");
  expect(spoken("link")).toContain(resetTexts.wholeLink);
  expect(spoken("repeat")).toContain(passwordTexts.different);
  expect(document.activeElement).toBe(field("link"));
  await type("new", "tiny");
  await press("Save password");
  expect(spoken("new")).toContain(passwordTexts.tooShort);
  expect(env.publicRequest).not.toHaveBeenCalled();
});

it("uses the link of the email without showing it, and ends with Sign in", async () => {
  await open(link);
  expect(field("link")).toBeNull();
  expect(host.innerHTML).not.toContain(token);
  await type("new", "long-enough");
  await type("repeat", "long-enough");
  await press("Save password");
  expect(env.publicRequest).toHaveBeenCalledWith(server, "/auth/password-reset/confirm", "POST", {
    token,
    password: "long-enough",
  });
  expect(host.textContent).toContain("Password changed");
  expect(host.querySelector("input")).toBeNull();
  await press("Sign in");
  expect(onSignIn).toHaveBeenCalledTimes(1);
});

it("asks for a new link when this one is old", async () => {
  env.publicRequest.mockRejectedValue(new NativeApiError(400, "reset_link_invalid", "Words of the server."));
  await open(link);
  await type("new", "long-enough");
  await type("repeat", "long-enough");
  await press("Save password");
  expect(spoken("link")).toContain(resetTexts.oldLink);
  expect(field("link").value).toBe("");
});

it("goes back to Sign in", async () => {
  await open();
  await press("Back to Sign in");
  expect(onSignIn).toHaveBeenCalledTimes(1);
});
