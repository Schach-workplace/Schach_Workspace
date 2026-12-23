// @vitest-environment happy-dom
// C-AUTH-05: the answer never says if an account exists.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { MessageProvider } from "../../ui/Message";
import { ForgotScreen } from "./ForgotScreen";
import { serverSilentText } from "./useSignIn";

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
const onBack = vi.fn();
const onHaveLink = vi.fn();
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  onBack.mockReset();
  onHaveLink.mockReset();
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
});

function byLabel(label: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`Nothing says "${label}" in ${host.innerHTML}`);
  return found;
}
const input = (label: string) => byLabel(label) as HTMLInputElement;
// The app loads expo-network only after a failure, so the answer can come a moment later
const settled = () => vi.dynamicImportSettled();
const press = (label: string) =>
  act(async () => {
    byLabel(label).click();
    await settled();
  });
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

const open = (initialEmail = "") =>
  act(async () => root.render(
    <MessageProvider>
      <ForgotScreen server={server} initialEmail={initialEmail} onBack={onBack} onHaveLink={onHaveLink} />
    </MessageProvider>,
  ));
const invalid = "Work email, required, Enter your work email.";

it("asks for the email under the field and sends nothing without it", async () => {
  await open();
  await press("Send the link");
  expect(alerts()).toEqual(["Enter your work email."]);
  expect(document.activeElement).toBe(byLabel(invalid));
  expect(phone.publicRequest).not.toHaveBeenCalled();
});

it.each(["founder@example.test", "nobody@example.test"])(
  "sends once and says the same for every address: %s",
  async (address) => {
    phone.publicRequest.mockResolvedValue({ message: "Words of the server" });
    await open(address);
    await enter("Work email, required");
    expect(phone.publicRequest.mock.calls).toEqual([
      [server, "/auth/password-reset/request", "POST", { email: address }],
    ]);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      "Check your emailIf this email has an account, a link is on its way.",
    );
    expect(host.textContent).not.toContain("Words of the server");
  },
);

it("puts the answer of the server under the field when the address is not an email", async () => {
  phone.publicRequest.mockRejectedValueOnce(new NativeApiError(422, "validation", "Enter a valid email address."));
  await open("person");
  await press("Send the link");
  expect(alerts()).toEqual(["Enter a valid email address."]);
  expect(onBack).not.toHaveBeenCalled();
});

it("tells missing internet and a silent server apart, and tries again", async () => {
  const unreachable = new NativeApiError(0, "network", "Cannot reach the company server.");
  phone.publicRequest.mockRejectedValueOnce(unreachable).mockRejectedValueOnce(unreachable);
  phone.connected = false;
  await open("person@example.test");
  await press("Send the link");
  expect(alerts()).toEqual([expect.stringContaining("No internetYou need it to send the link.")]);
  phone.connected = true;
  await press("Try again");
  expect(alerts()).toEqual([serverSilentText]);
  expect(input("Work email, required").value).toBe("person@example.test");
  expect(phone.publicRequest).toHaveBeenCalledTimes(2);
});

it("goes back to Sign in and opens the page for a link", async () => {
  await open();
  await press("I have a link");
  expect(onHaveLink).toHaveBeenCalledTimes(1);
  await press("Back to Sign in");
  expect(onBack).toHaveBeenCalledTimes(1);
});

it("helps the password manager and leaves room for text of 200%", async () => {
  phone.fontScale = 2;
  await open();
  await press("Send the link");
  expect(byLabel(invalid).getAttribute("autocomplete")).toBe("username");
  expectRoomForLargeText();
});
