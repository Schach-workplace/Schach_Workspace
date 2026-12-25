// @vitest-environment happy-dom
// C-ACCT-04: four rules, each with its text under the right field, and nothing is sent. Also: the answers of the
// server, and that the passwords are gone when the page closes or the app goes to the back.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { passwordTexts } from "../auth/passwordRules";
import { keptForms } from "../shell/keepForm";
import { ChangePasswordScreen } from "./ChangePasswordScreen";

const env = vi.hoisted(() => ({
  w: {} as { company: string; foreground: boolean; policyEpoch: number; session: { user: { id: string } } },
  request: vi.fn(),
  dismissTo: vi.fn(),
  say: vi.fn(),
}));
vi.mock("expo-router", () => ({ router: { dismissTo: env.dismissTo } }));
vi.mock("../../client", () => ({ client: { generation: 1, request: env.request } }));
vi.mock("../../ui/Message", () => ({ useMessage: () => env.say }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/PageFrame", () => ({
  PageFrame: ({ page, strip, onBack, children }: {
    page: string; strip?: ReactNode; onBack?: () => void; children?: ReactNode;
  }) => createElement("main", { "data-frame": page, "data-held": String(!!onBack) }, children, strip),
}));
vi.mock("../../ui/icons", () => {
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
  // Each press is a second later, so that none counts as a double tap
  vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
  env.request.mockReset().mockResolvedValue({ ok: true });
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

const show = () => act(async () => root.render(<ChangePasswordScreen />));
const field = (name: string) => host.querySelector<HTMLInputElement>(`[data-testid="change-password-${name}"]`)!;
const type = (name: string, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
    field(name).dispatchEvent(new Event("input", { bubbles: true }));
  });
const fill = async (current: string, next: string, repeat: string) => {
  await type("current", current);
  await type("new", next);
  await type("repeat", repeat);
};
const press = (label: string) =>
  act(async () => {
    const button = host.querySelector<HTMLElement>(`[aria-label="${label}"]`);
    if (!button) throw new Error(`Nothing says "${label}"`);
    button.click();
  });
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((one) => one.textContent);
const typed = () => ["current", "new", "repeat"].map((name) => field(name).value.length);

describe("the four rules", () => {
  it.each([
    ["no current password", ["", "long-enough", "long-enough"], "current", passwordTexts.noCurrent],
    ["a short new password", ["old-one", "tiny", "tiny"], "new", passwordTexts.tooShort],
    ["two different passwords", ["old-one", "long-enough", "other-words"], "repeat", passwordTexts.different],
    ["the password of today", ["long-enough", "long-enough", "long-enough"], "new", passwordTexts.notNew],
  ])("%s: the text stands under its field and nothing is sent", async (_why, [current, next, repeat], name, text) => {
    await show();
    await fill(current, next, repeat);
    await press("Change password");
    expect(alerts()).toEqual([text]);
    expect(field(name).getAttribute("aria-label")).toContain(text);
    expect(document.activeElement).toBe(field(name));
    expect(env.request).not.toHaveBeenCalled();
  });

  it("marks both empty fields and goes to the first one", async () => {
    await show();
    await press("Change password");
    expect(alerts()).toEqual([passwordTexts.noCurrent, passwordTexts.tooShort]);
    expect(document.activeElement).toBe(field("current"));
  });
});

describe("the answer of the server", () => {
  it("goes back to Account with the card Password changed", async () => {
    await show();
    await fill("old-one", "long-enough", "long-enough");
    await press("Change password");
    expect(env.request).toHaveBeenCalledTimes(1);
    expect(env.request).toHaveBeenCalledWith("/auth/password", "POST", {
      currentPassword: "old-one",
      newPassword: "long-enough",
    });
    expect(env.say).toHaveBeenCalledTimes(1);
    expect(env.say).toHaveBeenCalledWith({
      kind: "done",
      title: "Password changed",
      detail: "Your other devices were signed out.",
    });
    expect(env.dismissTo).toHaveBeenCalledWith({ pathname: "/account", params: { company: "c" } });
  });

  it("puts a wrong password under its field and keeps the page", async () => {
    env.request.mockRejectedValue(Object.assign(new Error("Current password is incorrect."), { code: "invalid_password" }));
    await show();
    await fill("wrong-one", "long-enough", "long-enough");
    await press("Change password");
    expect(alerts()).toEqual([passwordTexts.wrongCurrent]);
    expect(document.activeElement).toBe(field("current"));
    expect(env.say).not.toHaveBeenCalled();
    expect(env.dismissTo).not.toHaveBeenCalled();
  });

  it("says that nothing answered, keeps the fields and tries again", async () => {
    env.request.mockRejectedValueOnce(Object.assign(new Error("No answer."), { code: "network" }));
    await show();
    await fill("old-one", "long-enough", "long-enough");
    await press("Change password");
    expect(alerts().join()).toContain("We cannot reach Workplace.");
    expect(typed()).toEqual([7, 11, 11]);
    await press("Try again. Change password");
    expect(env.request).toHaveBeenCalledTimes(2);
    expect(env.dismissTo).toHaveBeenCalledTimes(1);
  });

  it("holds the page while the password is sent", async () => {
    let answer = (_value: unknown) => {};
    env.request.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await show();
    const held = () => host.querySelector("main")?.getAttribute("data-held");
    expect(held()).toBe("false");
    await fill("old-one", "long-enough", "long-enough");
    await press("Change password");
    expect(held()).toBe("true");
    await press("Changing…");
    expect(env.request).toHaveBeenCalledTimes(1);
    await act(async () => answer({ ok: true }));
    expect(env.dismissTo).toHaveBeenCalledTimes(1);
  });
});

describe("secret text", () => {
  it("is hidden and in no kept form", async () => {
    await show();
    await fill("old-one", "long-enough", "long-enough");
    expect(["current", "new", "repeat"].map((name) => field(name).type)).toEqual(["password", "password", "password"]);
    expect(keptForms.unsaved).toBe(false);
  });

  it.each([
    ["the app goes to the back", { foreground: false }],
    ["the company changes", { company: "d" }],
    ["the rights change", { policyEpoch: 2 }],
  ])("is cleared when %s", async (_why, change) => {
    await show();
    await fill("old-one", "long-enough", "long-enough");
    env.w = { ...env.w, ...change };
    await show();
    expect(typed()).toEqual([0, 0, 0]);
  });

  it("is cleared when the page closes", async () => {
    await show();
    await fill("old-one", "long-enough", "long-enough");
    await act(async () => root.render(null));
    await show();
    expect(typed()).toEqual([0, 0, 0]);
  });
});
