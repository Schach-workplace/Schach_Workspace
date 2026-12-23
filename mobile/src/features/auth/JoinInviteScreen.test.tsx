// @vitest-environment happy-dom
// C-AUTH-06: the join page: known account, fixed name, one password.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../client";
import { JoinInviteScreen } from "./JoinInviteScreen";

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
const token = "ab".repeat(32);
const goodLink = `${server}/#/invitation?token=${token}`;
const invitation = {
  email: "new@example.test",
  companyName: "Fictional Works",
  role: "member",
  invitedByName: "Fictional Founder",
};
const signIn = vi.fn(async (_email: string, _password: string): Promise<void> => {});
const onSignIn = vi.fn();
const onBack = vi.fn();
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  signIn.mockReset().mockResolvedValue(undefined);
  onSignIn.mockReset();
  onBack.mockReset();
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

const open = (initialLink?: string) =>
  act(async () => {
    root.render(
      <JoinInviteScreen server={server} initialLink={initialLink} signIn={signIn} onSignIn={onSignIn} onBack={onBack} />,
    );
    await settled();
  });
/** The server answers the check of the link, then the given answers to joining. */
function answer(preview: object, ...joins: (Error | object)[]) {
  phone.publicRequest.mockImplementation(async (_server, path) => {
    if (path === "/invitations/preview") return preview;
    const next = joins.shift();
    if (next instanceof Error) throw next;
    return next;
  });
}
const joined = () => phone.publicRequest.mock.calls.filter((call) => call[1] === "/invitations/join");
const nameField = "Your name, required";
const passwordField = "Choose a password, required";

it("asks for the whole link first", async () => {
  await open();
  await press("Join");
  expect(alerts()).toEqual(["Paste the whole link from your invitation."]);
  expect(phone.publicRequest).not.toHaveBeenCalled();
});

it("shows the company, the invited email and the role as soon as the link is complete", async () => {
  answer({ invitation, accountExists: false });
  await open();
  await type("Invitation link, required", goodLink);
  expect(host.querySelector('[data-testid="join-company"]')?.textContent).toContain("Fictional Works");
  expect(host.textContent).toContain("Invited by Fictional Founder");
  expect(says("Email, new@example.test")).toBe(true);
  expect(says("Role, Member")).toBe(true);
  expect(says("Join Fictional Works")).toBe(true);
  expect(says("Invitation link, required")).toBe(false);
  expect(host.innerHTML).not.toContain(token);
});

it("checks a link of an email at once and never shows it", async () => {
  let finish!: (preview: object) => void;
  phone.publicRequest.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await open(goodLink);
  expect(phone.publicRequest).toHaveBeenCalledWith(server, "/invitations/preview", "POST", { token });
  expect(host.textContent).toContain("Checking your invitation…");
  expect(host.innerHTML).not.toContain(token);
  await act(async () => finish({ invitation, accountExists: false }));
  expect(says("Join Fictional Works")).toBe(true);
});

it("has one password with Show, an error under each field, and joins once", async () => {
  answer({ invitation, accountExists: false }, { email: "new@example.test" });
  await open(goodLink);
  expect(host.querySelectorAll('input[type="password"]')).toHaveLength(1);
  expect(input(passwordField).getAttribute("autocomplete")).toBe("new-password");
  expect(says("Show password")).toBe(true);
  expect(host.textContent).toContain("Use at least 8 characters.");
  await press("Join Fictional Works");
  expect(alerts()).toEqual(["Enter your name.", "Use at least 8 characters."]);
  expect(document.activeElement).toBe(byLabel(`${nameField}, Enter your name.`));
  expect(joined()).toEqual([]);
  await type(`${nameField}, Enter your name.`, "New Person");
  await type(`${passwordField}, Use at least 8 characters.`, "new-password");
  await enter(`${passwordField}, Use at least 8 characters.`);
  expect(joined()).toEqual([
    [server, "/invitations/join", "POST", { token, name: "New Person", password: "new-password" }],
  ]);
  expect(signIn).toHaveBeenCalledWith("new@example.test", "new-password");
  expect(onSignIn).not.toHaveBeenCalled();
});

it("shows a name set by the company as fixed text", async () => {
  answer(
    { invitation: { ...invitation, employeeName: "Fixed Person" }, accountExists: false },
    { email: "new@example.test" },
  );
  await open(goodLink);
  expect(says(nameField)).toBe(false);
  expect(says("Your name, Fixed Person, Set by your company.")).toBe(true);
  await type(passwordField, "new-password");
  await press("Join Fictional Works");
  expect(joined()[0]?.[3]).toEqual({ token, name: "Fixed Person", password: "new-password" });
});

it("asks a known person to sign in, without name and password", async () => {
  answer({ invitation, accountExists: true });
  await open(goodLink);
  expect(host.textContent).toContain("You already have an account. Sign in to answer.");
  expect(says(nameField)).toBe(false);
  expect(says(passwordField)).toBe(false);
  await press("Sign in");
  expect(onSignIn).toHaveBeenCalledWith("new@example.test");
  expect(joined()).toEqual([]);
});

it("shows the words of the server for a dead link and asks for another one", async () => {
  const words = "This invitation has expired, was withdrawn or was already answered. Ask for a new invitation.";
  phone.publicRequest.mockRejectedValueOnce(new NativeApiError(400, "invitation_invalid", words));
  await open(goodLink);
  expect(alerts()).toEqual([words]);
  expect(says("Invitation link, required")).toBe(true);
});

it("tells missing internet apart and checks the link again", async () => {
  phone.connected = false;
  answer({ invitation, accountExists: false });
  phone.publicRequest.mockRejectedValueOnce(new NativeApiError(0, "network", "Cannot reach."));
  await open(goodLink);
  expect(alerts()).toEqual([expect.stringContaining("No internetYou need it to check the link.")]);
  await press("Try again");
  expect(alerts()).toEqual([]);
  expect(says("Join Fictional Works")).toBe(true);
});

it("goes back to Sign in and leaves room for text of 200%", async () => {
  phone.fontScale = 2;
  answer({ invitation, accountExists: false });
  await open(goodLink);
  expectRoomForLargeText();
  await press("Back to Sign in");
  expect(onBack).toHaveBeenCalledTimes(1);
});
