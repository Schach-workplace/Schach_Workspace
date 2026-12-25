// @vitest-environment happy-dom
// M11-T03.3: the two steps of Change email. The rules and the errors are in useChangeEmail.test.ts.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emailTexts } from "../useChangeEmail";
import { ChangeEmailScreen } from "./ChangeEmailScreen";

const env = vi.hoisted(() => ({
  w: {} as Record<string, unknown>,
  answers: {} as Record<string, unknown>,
  request: vi.fn(),
  dismissTo: vi.fn(),
  say: vi.fn(),
  reloadSession: vi.fn(async () => {}),
  refresh: vi.fn(async () => {}),
}));
vi.mock("expo-router", () => ({ router: { dismissTo: env.dismissTo } }));
vi.mock("../../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../shell/PageFrame", () => ({
  PageFrame: ({ page, strip, children }: { page: string; strip?: ReactNode; children?: ReactNode }) =>
    createElement("main", { "data-frame": page }, children, strip),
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
  };
});

let root: Root;
let host: HTMLElement;
let now = 0;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000)); // no press is a double tap
  env.answers = {
    "/auth/email": { enabled: true, mailAvailable: true },
    "/auth/email/request": { pendingEmail: "new@example.test" },
    "/auth/email/confirm": { email: "new@example.test" },
  };
  env.request.mockReset().mockImplementation(async (path: string) => {
    const answer = env.answers[path];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, reloadSession: env.reloadSession, refresh: env.refresh,
    session: { user: { id: "me", email: "old@example.test" } },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const show = () => act(async () => root.render(<ChangeEmailScreen />));
const field = (name: string) => host.querySelector<HTMLInputElement>(`[data-testid="change-email-${name}"]`)!;
const type = (name: string, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
    field(name).dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (label: string) =>
  act(async () => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());

it("sends a code to the new email, takes the code and goes back to Account", async () => {
  await show();
  expect(host.textContent).toContain("old@example.test");
  await type("new", "new@example.test");
  await type("password", "synthetic");
  await press("Send code");
  expect(host.textContent).toContain("We sent a code to new@example.test. It works for 15 minutes.");
  expect(field("password")).toBeNull();
  await type("code", "001234");
  await press("Change email");
  expect(env.say).toHaveBeenCalledWith({
    kind: "done",
    title: "Email changed",
    detail: "Your other devices were signed out.",
  });
  expect(env.dismissTo).toHaveBeenCalledWith({ pathname: "/account", params: { company: "c" } });
  expect(env.reloadSession).toHaveBeenCalledTimes(1);
  expect(env.refresh).toHaveBeenCalledTimes(1);
});

it("marks the empty fields and goes to the first one", async () => {
  await show();
  await press("Send code");
  expect(document.activeElement).toBe(field("new"));
  expect(field("new").getAttribute("aria-label")).toContain(emailTexts.noEmail);
  expect(env.request).toHaveBeenCalledTimes(1);
});

it("opens step 2 for a waiting code, and goes back to another email", async () => {
  env.answers["/auth/email"] = { enabled: true, mailAvailable: true, pendingEmail: "new@example.test" };
  await show();
  expect(field("code")).not.toBeNull();
  await press("Use another email or send a new code");
  expect(field("new").value).toBe("new@example.test");
});

it("clears the password in the background", async () => {
  await show();
  await type("password", "synthetic");
  env.w = { ...env.w, foreground: false };
  await show();
  env.w = { ...env.w, foreground: true };
  await show();
  expect(field("password").value).toBe("");
});

it("has words for no mail, switched off and a failed read", async () => {
  env.answers["/auth/email"] = { enabled: true, mailAvailable: false };
  await show();
  expect(host.textContent).toContain(emailTexts.noMail);
  expect(field("submit")).toBeNull();
  await act(async () => root.render(null));
  env.answers["/auth/email"] = { enabled: false, mailAvailable: true };
  await show();
  expect(host.textContent).toContain(emailTexts.switchedOff);
  await act(async () => root.render(null));
  env.answers["/auth/email"] = new Error("No answer.");
  await show();
  env.answers["/auth/email"] = { enabled: true, mailAvailable: true };
  await press("Try again");
  expect(field("new")).not.toBeNull();
});
