// @vitest-environment happy-dom
// C-AUTH-02: the code field takes 6 digits, a wrong code is cleared, and Back forgets the password and the code.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { TwoStepCodeScreen } from "./TwoStepCodeScreen";
import { useSignIn, type SignIn } from "./useSignIn";

const phone = vi.hoisted(() => ({ connected: true }));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-router", () => ({ useLocalSearchParams: () => ({}) }));
vi.mock("expo-network", () => ({ getNetworkStateAsync: async () => ({ isConnected: phone.connected }) }));
vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null, Rect: () => null }));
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
// The web build has no keyboard events and no screen reader
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    AccessibilityInfo: {
      addEventListener: () => ({ remove() {} }),
      isReduceMotionEnabled: async () => true,
      isScreenReaderEnabled: async () => false,
      getRecommendedTimeoutMillis: async (time: number) => time,
      announceForAccessibility: () => {},
    },
    Keyboard: {
      isVisible: () => false,
      metrics: () => undefined,
      addListener: () => ({ remove() {} }),
      dismiss: () => {},
    },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  };
});
vi.mock("../../client", async (original) => ({
  ...(await original<typeof import("../../client")>()),
  client: { endpoint: "", publicRequest: async () => ({}) },
}));

const signIn = vi.fn(async (..._args: string[]): Promise<void> => {});
let form: SignIn;
let root: Root;
let host: HTMLElement;
let now = 0;

function Page({ onForm }: { onForm: (value: SignIn) => void }) {
  const value = useSignIn(
    { session: null, restoring: false, error: "", setError: () => {}, signIn },
    { newPage: true },
  );
  useEffect(() => onForm(value));
  return value.page === "code" ? <TwoStepCodeScreen form={value} /> : <p>Sign-in page</p>;
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("__DEV__", false);
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", "https://work.example.test");
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000)); // no press is a double tap
  phone.connected = true;
  signIn.mockReset().mockResolvedValue(undefined);
  signIn.mockRejectedValueOnce(new NativeApiError(401, "mfa_required", "Verify"));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<Page onForm={(value) => { form = value; }} />));
  await act(async () => {
    form.setEmail("person@example.test");
    form.setPassword("synthetic");
  });
  await act(async () => form.submit());
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const field = () => host.querySelector<HTMLInputElement>('[data-testid="two-step-code-field"]')!;
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (label: string) =>
  act(async () => {
    host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click();
    await vi.dynamicImportSettled();
  });

it("takes only 6 digits and sends them", async () => {
  expect(host.textContent).toContain("Enter your code");
  await type("12a3 4567");
  expect(field().value).toBe("123456");
  await press("Sign in");
  expect(signIn).toHaveBeenLastCalledWith("https://work.example.test", "person@example.test", "synthetic", "123456", "");
});

it("clears a wrong code and shows why", async () => {
  signIn.mockRejectedValueOnce(new NativeApiError(401, "invalid_mfa", "Invalid code"));
  await type("123456");
  await press("Sign in");
  expect(field().value).toBe("");
  expect(host.querySelector('[role="alert"]')?.textContent).toBeTruthy();
});

it("takes a recovery code instead", async () => {
  await type("123");
  await press("Use a recovery code");
  expect(field().value).toBe("");
  await type("ABCDEF01");
  await press("Sign in");
  expect(signIn.mock.calls.at(-1)?.slice(-2)).toEqual(["", "abcdef01"]);
});

it("forgets the password and the code on the way back", async () => {
  await type("123456");
  await press("Back to Sign in");
  expect(host.textContent).toBe("Sign-in page");
  expect(form.password).toBe("");
  expect(form.code).toBe("");
});

it("shows the card without internet and tries again", async () => {
  phone.connected = false;
  signIn.mockRejectedValueOnce(new NativeApiError(0, "network", "No answer."));
  await type("123456");
  await press("Sign in");
  expect(form.noInternet).toBe(true);
  expect(host.textContent).toContain("internet");
});
