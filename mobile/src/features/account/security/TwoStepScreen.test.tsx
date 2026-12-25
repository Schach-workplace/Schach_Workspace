// @vitest-environment happy-dom
// C-ACCT-03: leaving with open recovery codes asks first. Also: the steps, a wrong password, and turning it off.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keptForms } from "../../shell/keepForm";
import { TwoStepScreen } from "./TwoStepScreen";
import { twoStepTexts } from "./useTwoStep";

const env = vi.hoisted(() => ({
  w: {} as { company: string; foreground: boolean; policyEpoch: number; session: { user: { id: string } } },
  answers: {} as Record<string, unknown>,
  request: vi.fn(),
  say: vi.fn(),
  held: false,
  leave: (_event: { repeat: () => void }) => {},
  free: vi.fn(),
  openURL: vi.fn(),
}));
vi.mock("expo-router", () => ({
  usePreventRemove: (held: boolean, callback: typeof env.leave) => {
    env.held = held;
    env.leave = callback;
    return env.free;
  },
}));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ page, strip, children }: { page: string; strip?: ReactNode; children?: ReactNode }) =>
    createElement("main", { "data-frame": page }, children, strip),
}));
// The sheet has its own test
vi.mock("../../../ui/ConfirmSheet", () => ({
  ConfirmSheet: ({ open, title, confirmLabel, cancelLabel = "Go back", onConfirm, onClose }: {
    open: boolean; title: string; confirmLabel: string; cancelLabel?: string; onConfirm: () => void; onClose: () => void;
  }) =>
    open
      ? createElement(
          "section",
          { "aria-label": title },
          createElement("button", { "data-sheet": confirmLabel, onClick: onConfirm }),
          createElement("button", { "data-sheet": cancelLabel, onClick: onClose }),
        )
      : null,
}));
vi.mock("../../../ui/icons", () => {
  const made: Record<string, unknown> = {};
  return {
    icons: new Proxy({}, {
      get: (_target, name) => (made[String(name)] ??= () => createElement("i", { "data-icon": String(name) })),
    }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("react-native", async () => {
  const web = await vi.importActual<typeof import("react-native")>("react-native-web");
  return {
    ...web,
    Platform: { ...web.Platform, OS: "android" },
    Keyboard: { dismiss: () => {}, isVisible: () => false, addListener: () => ({ remove() {} }) },
    Linking: { openURL: env.openURL },
  };
});

let root: Root;
let host: HTMLElement;
let now = 0;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000)); // no press is a double tap
  env.held = false;
  env.openURL.mockReset().mockResolvedValue(true);
  env.answers = {
    "/auth/mfa": { enabled: false, configured: true },
    "/auth/mfa/setup": { secret: "FICTIONALKEY", uri: "otpauth://totp/fictional" },
    "/auth/mfa/confirm": { recoveryCodes: ["fictional-one", "fictional-two"] },
    "/auth/mfa/disable": { ok: true },
  };
  env.request.mockReset().mockImplementation(async (path: string) => {
    const answer = env.answers[path];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  env.w = { company: "c", foreground: true, policyEpoch: 1, session: { user: { id: "me" } } };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const show = () => act(async () => root.render(<TwoStepScreen />));
const field = (name: string) => host.querySelector<HTMLInputElement>(`[data-testid="two-step-${name}"]`)!;
const type = (name: string, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
    field(name).dispatchEvent(new Event("input", { bubbles: true }));
  });
const tap = (selector: string) =>
  act(async () => {
    const button = host.querySelector<HTMLElement>(selector);
    if (!button) throw new Error(`There is no ${selector}`);
    button.click();
  });
const press = (label: string) => tap(`[aria-label="${label}"]`);
const answer = (label: string) => tap(`[data-sheet="${label}"]`);
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((one) => one.textContent);
const openCodes = async () => {
  await show();
  await type("password", "synthetic");
  await press("Set up");
  await type("code", "123456");
  await press("Turn on");
};

it("asks before it leaves with open recovery codes", async () => {
  await openCodes();
  expect(host.textContent).toContain("Save these codes. You see them only once.");
  expect(host.textContent).toContain("fictional-one");
  expect(env.held).toBe(true);

  const repeat = vi.fn();
  await act(async () => env.leave({ repeat }));
  await answer("Stay");
  expect(repeat).not.toHaveBeenCalled();
  expect(host.textContent).toContain("fictional-one");

  await act(async () => env.leave({ repeat }));
  await answer("Leave");
  expect(env.free).toHaveBeenCalledTimes(1);
  expect(repeat).toHaveBeenCalledTimes(1);
  expect(host.innerHTML).not.toContain("fictional-one");
});

it("goes from the password to the key, the code and the recovery codes", async () => {
  await show();
  expect(field("password").type).toBe("password");
  await type("password", "synthetic");
  await press("Set up");
  expect(host.textContent).toContain("FICTIONALKEY");
  expect(env.held).toBe(false);
  await press("Open my authenticator app");
  expect(env.openURL).toHaveBeenCalledWith("otpauth://totp/fictional");
  await type("code", "123456");
  await press("Turn on");
  expect(host.innerHTML).not.toContain("FICTIONALKEY");
  await press("I saved my codes");
  expect(host.innerHTML).not.toContain("fictional-one");
  expect(host.textContent).toContain("Two-step sign-in is on");
  expect(env.say).toHaveBeenCalledTimes(1);
  expect(env.held).toBe(false);
  expect(keptForms.unsaved).toBe(false);
});

it("says that the password is not right and shows no key", async () => {
  env.answers["/auth/mfa/setup"] = Object.assign(new Error("Words of the server."), { code: "invalid_password" });
  await show();
  await type("password", "wrong-one");
  await press("Set up");
  expect(alerts()).toEqual([twoStepTexts.wrongPassword]);
  expect(document.activeElement).toBe(field("password"));
  expect(field("key")).toBeNull();
});

it("says how to go on when no authenticator app opens, without the link", async () => {
  env.openURL.mockRejectedValue(new Error("Could not open otpauth://totp/fictional"));
  await show();
  await type("password", "synthetic");
  await press("Set up");
  await press("Open my authenticator app");
  expect(alerts()).toEqual(["We could not open an authenticator app. Type the key into the app yourself."]);
});

it("hides the key in the background and still takes the code after it", async () => {
  await show();
  await type("password", "synthetic");
  await press("Set up");
  env.w = { ...env.w, foreground: false };
  await show();
  expect(host.innerHTML).not.toContain("FICTIONALKEY");
  env.w = { ...env.w, foreground: true };
  await show();
  expect(host.innerHTML).not.toContain("FICTIONALKEY");
  expect(host.textContent).toContain("The key is hidden now.");
  await type("code", "123456");
  await press("Turn on");
  expect(host.textContent).toContain("fictional-one");
});

it("asks before it turns off, and not while a field is empty", async () => {
  env.answers["/auth/mfa"] = { enabled: true, configured: true };
  await show();
  await tap('[data-testid="two-step-turn-off"]');
  await tap('[data-testid="two-step-submit"]');
  expect(alerts()).toHaveLength(2);
  expect(host.querySelector("section")).toBeNull();
  await type("password", "synthetic");
  await press("Use a recovery code");
  await type("code", "ABCDEF01");
  await tap('[data-testid="two-step-submit"]');
  expect(env.request).toHaveBeenCalledTimes(1);
  await answer("Turn off");
  expect(env.request).toHaveBeenLastCalledWith("/auth/mfa/disable", "POST", {
    password: "synthetic",
    recoveryCode: "abcdef01",
  });
  expect(env.say).toHaveBeenCalledTimes(1);
  expect(field("password").value).toBe("");
});

it("explains a server without two-step sign-in and a failed read", async () => {
  env.answers["/auth/mfa"] = { enabled: false, configured: false };
  await show();
  expect(host.textContent).toContain("Not available yet");
  await act(async () => root.render(null));
  env.answers["/auth/mfa"] = new Error("No answer.");
  await show();
  expect(host.textContent).toContain("We could not load this page");
  env.answers["/auth/mfa"] = { enabled: false, configured: true };
  await press("Try again");
  expect(field("password")).not.toBeNull();
});
