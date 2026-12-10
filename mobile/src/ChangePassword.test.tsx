// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ChangePassword, { changePasswordProblem } from "./ChangePassword";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./client", () => ({ client: { request: env.request } }));
vi.mock("./Workspace", () => ({ styles: {} }));
vi.mock("./MobileUI", () => ({ mobileUI: {} }));
vi.mock("./ConnectUI", () => ({
  Action: ({ title, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("react-native", () => ({
  View: ({ children }: any) => createElement("div", {}, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: ({ accessibilityLabel, value, onChangeText }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      value,
      onInput: (e: any) => onChangeText(e.target.value),
    }),
}));

let root: ReturnType<typeof createRoot> | null = null;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.request.mockReset();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

it("validates like the server", () => {
  expect(
    changePasswordProblem("", "a-long-password!", "a-long-password!"),
  ).toMatch(/current/);
  expect(changePasswordProblem("old", "short", "short")).toMatch(/12/);
  expect(
    changePasswordProblem("old", "a-long-password!", "different-pass!!"),
  ).toMatch(/match/);
  expect(
    changePasswordProblem(
      "a-long-password!",
      "a-long-password!",
      "a-long-password!",
    ),
  ).toMatch(/not using/);
  expect(
    changePasswordProblem("old", "a-long-password!", "a-long-password!"),
  ).toBe("");
});

it("changes the password and clears the fields", async () => {
  env.request.mockResolvedValue({ ok: true });
  const c = document.createElement("div");
  root = createRoot(c);
  await act(async () => root!.render(createElement(ChangePassword)));
  const type = async (label: string, value: string) => {
    const i = c.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
    await act(async () => {
      i.value = value;
      i.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const button = () =>
    [...c.querySelectorAll("button")].find(
      (b) => b.textContent === "Change password",
    ) as HTMLButtonElement;
  expect(button().disabled).toBe(true);
  await type("Current password", "Old-password!2026");
  await type("New password", "New-password!2026");
  await type("Repeat new password", "New-password!2026");
  expect(button().disabled).toBe(false);
  await act(async () => button().click());
  expect(env.request).toHaveBeenCalledWith("/auth/password", "POST", {
    currentPassword: "Old-password!2026",
    newPassword: "New-password!2026",
  });
  expect(c.textContent).toContain("Password changed.");
  expect(
    (c.querySelector('[aria-label="New password"]') as HTMLInputElement).value,
  ).toBe("");
});
