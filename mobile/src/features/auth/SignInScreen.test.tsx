// @vitest-environment happy-dom
// C-AUTH-01: the sign-in page: missing fields, reasons, no internet, parts for developers.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { SignInScreen } from "./SignInScreen";
import { serverSilentText, useSignIn, type SignInOptions, type SignInWorkspace } from "./useSignIn";

const phone = vi.hoisted(() => ({
  connected: true,
  fontScale: 1,
  height: 844,
  dismiss: vi.fn(),
  publicRequest: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({})),
}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-router", () => ({ useLocalSearchParams: () => ({}) }));
vi.mock("expo-network", () => ({
  getNetworkStateAsync: async () => ({ isConnected: phone.connected }),
}));
vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null, Rect: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 26, left: 0 }),
}));
vi.mock("../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) =>
        (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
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
      dismiss: phone.dismiss,
    },
    useWindowDimensions: () => ({ width: 390, height: phone.height, scale: 1, fontScale: phone.fontScale }),
  };
});
vi.mock("../../client", async (original) => ({
  ...(await original<typeof import("../../client")>()),
  client: { endpoint: "", publicRequest: phone.publicRequest },
}));

const server = "https://work.example.test";
const signIn = vi.fn(async (..._args: string[]): Promise<void> => {});
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("__DEV__", false);
  vi.stubEnv("EXPO_PUBLIC_SERVER_URL", server);
  signIn.mockReset().mockResolvedValue(undefined);
  Object.assign(phone, { connected: true, fontScale: 1, height: 844 });
  phone.dismiss.mockClear();
  phone.publicRequest.mockReset().mockResolvedValue({});
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function byLabel(label: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
  return found;
}
const says = (label: string) => host.querySelector(`[aria-label="${label}"]`) !== null;
const input = (label: string) => byLabel(label) as HTMLInputElement;
// The app loads expo-network only after a failure, so the answer can come a moment later
const settled = () => vi.dynamicImportSettled();
const press = (label: string) =>
  act(async () => {
    byLabel(label).click();
    await settled();
  });
async function type(label: string, value: string) {
  const field = input(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const enter = (label: string) =>
  act(async () => {
    byLabel(label).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settled();
  });
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);

// Text of 200% needs room: no box around words may have a fixed height
function expectRoomForLargeText() {
  for (const element of host.querySelectorAll<HTMLElement>("*")) {
    const hasWords = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim());
    if (!hasWords) continue;
    for (let box: HTMLElement | null = element; box && box !== host; box = box.parentElement) {
      expect(box.className).not.toMatch(/\br-(height|maxHeight)-/);
      expect(box.style.height).toBe("");
    }
  }
}

type PageProps = { workspace?: Partial<SignInWorkspace>; options?: SignInOptions; error?: string };
function Page({ workspace, options, error }: PageProps) {
  const form = useSignIn(
    { session: null, restoring: false, error: "", setError: () => {}, signIn, ...workspace },
    { newPage: true, ...options },
  );
  return <SignInScreen form={form} error={error} />;
}
const open = (props: PageProps = {}) => act(async () => root.render(<Page {...props} />));
async function fill() {
  await type("Email or employee ID", "person@example.test");
  await type("Password", "Fictional secret");
}

it("gives each empty field its own error, moves to the first one and sends nothing", async () => {
  await open();
  await press("Sign in");
  expect(alerts()).toEqual(["Enter your email or employee ID.", "Enter your password."]);
  expect(document.activeElement).toBe(byLabel("Email or employee ID, Enter your email or employee ID."));
  await type("Email or employee ID, Enter your email or employee ID.", "OPS/12");
  await new Promise((done) => setTimeout(done, 450)); // a faster second tap counts as a double tap
  await press("Sign in");
  expect(alerts()).toEqual(["Enter your password."]);
  expect(document.activeElement).toBe(byLabel("Password, Enter your password."));
  expect(signIn).not.toHaveBeenCalled();
  expect(phone.dismiss).not.toHaveBeenCalled();
});

it("helps the password manager and has a spoken word for Show and Hide", async () => {
  await open();
  expect(byLabel("Email or employee ID").getAttribute("autocomplete")).toBe("username");
  expect(byLabel("Password").getAttribute("autocomplete")).toBe("current-password");
  expect(input("Password").type).toBe("password");
  await press("Show password");
  expect(input("Password").type).toBe("text");
  await press("Hide password");
  expect(input("Password").type).toBe("password");
});

it("goes on with Enter and sends once", async () => {
  let finish!: () => void;
  signIn.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  await open();
  await fill();
  await enter("Email or employee ID");
  expect(document.activeElement).toBe(byLabel("Password"));
  expect(signIn).not.toHaveBeenCalled();
  await enter("Password");
  expect(byLabel("Signing in…").getAttribute("aria-busy")).toBe("true");
  await press("Signing in…");
  expect(signIn).toHaveBeenCalledTimes(1);
  expect(signIn).toHaveBeenCalledWith(server, "person@example.test", "Fictional secret", "", "");
  await act(async () => finish());
  expect(says("Sign in")).toBe(true);
});

it("shows a wrong password in red with the words of the server and keeps the email", async () => {
  const words = "Email, employee ID or password is incorrect.";
  signIn.mockRejectedValueOnce(new NativeApiError(401, "invalid_credentials", words));
  await open();
  await fill();
  await press("Sign in");
  expect(alerts()).toEqual([words]);
  expect(host.textContent).not.toContain("No internet");
  expect(input("Email or employee ID").value).toBe("person@example.test");
});

it("tells missing internet apart, keeps the typed data and sends it again", async () => {
  const unreachable = new NativeApiError(0, "network", "Could not reach Workspace.");
  signIn.mockRejectedValueOnce(unreachable).mockRejectedValueOnce(unreachable);
  phone.connected = false;
  await open();
  await fill();
  await press("Sign in");
  expect(alerts()).toEqual([expect.stringContaining("No internetYou need it to sign in.")]);
  await press("Not now");
  expect(alerts()).toEqual([]);
  expect(input("Password").value).toBe("Fictional secret");
  await enter("Password");
  await press("Try again");
  expect(signIn).toHaveBeenCalledTimes(3);
  expect(signIn.mock.calls[2]).toEqual(signIn.mock.calls[0]);
  expect(alerts()).toEqual([]);
});

it("blames the server and not the internet when only the server is silent", async () => {
  signIn.mockRejectedValueOnce(new NativeApiError(0, "network", "Could not reach Workspace."));
  await open();
  await fill();
  await press("Sign in");
  expect(alerts()).toEqual([serverSilentText]);
  expect(says("Try again")).toBe(false);
});

it.each([
  [{ options: { reason: "session_ended" } }, "Your sign-in has ended. Please sign in again."],
  [
    { workspace: { error: "Signed out on this device. Workplace could not confirm server sign-out." } },
    "You are signed out on this phone. We could not tell the server.",
  ],
] satisfies [PageProps, string][])("says why the page opened", async (props, words) => {
  await open(props);
  expect(host.textContent).toContain(words);
  expect(alerts()).toEqual([]);
});

it("shows an error of the workspace, for example when the last session could not be checked", async () => {
  await open({ error: "Cannot reach the company server." });
  expect(alerts()).toEqual(["Cannot reach the company server."]);
});

it("hides Forgot password when the server cannot send email", async () => {
  vi.useFakeTimers();
  phone.publicRequest.mockResolvedValue({ available: false });
  await open();
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(says("Forgot password?")).toBe(false);
  expect(says("Use an invitation link")).toBe(true);
});

it("shows the server field only in a development build", async () => {
  await open();
  expect(says("Use a different server")).toBe(false);
  expect(says("Company server")).toBe(false);
  await act(async () => root.unmount());
  root = createRoot(host);
  vi.stubGlobal("__DEV__", true);
  await open();
  await press("Use a different server");
  expect(input("Company server").value).toBe(server);
  expect(says("Use a different server")).toBe(false);
});

it("leaves room for text of 200%, and the card stands where the person looks", async () => {
  phone.fontScale = 2;
  phone.connected = false;
  signIn.mockRejectedValueOnce(new NativeApiError(0, "network", "Could not reach Workspace."));
  await open();
  await fill();
  await press("Sign in");
  expectRoomForLargeText();
  const card = host.querySelector('[role="alert"]')!;
  expect(card.compareDocumentPosition(byLabel("Sign in")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
