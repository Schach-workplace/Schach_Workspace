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
  ui: {},
  Action: ({ title, onPress, disabled }: any) =>
    createElement("button", { onClick: onPress, disabled }, title),
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (value: unknown) => value },
  View: ({ children }: any) => createElement("div", {}, children),
  Pressable: ({ accessibilityLabel, onPress, disabled, children }: any) =>
    createElement("button", { "aria-label": accessibilityLabel, onClick: onPress, disabled }, children),
  Text: ({ children }: any) => createElement("span", {}, children),
  TextInput: ({ accessibilityLabel, value, onChangeText, secureTextEntry }: any) =>
    createElement("input", {
      "aria-label": accessibilityLabel,
      type: secureTextEntry ? "password" : "text",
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
  expect(changePasswordProblem("old", "1234567", "1234567")).toMatch(/8/);
  expect(changePasswordProblem("old", "🔑".repeat(7), "🔑".repeat(7))).toMatch(/8/);
  expect(changePasswordProblem("old", "🔑".repeat(8), "🔑".repeat(8))).toBe("");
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
  await type("New password", "New1234");
  await type("Repeat new password", "New1234");
  expect(button().disabled).toBe(true);
  await type("New password", "New12345");
  await type("Repeat new password", "New12345");
  const newPassword = c.querySelector<HTMLInputElement>('[aria-label="New password"]')!;
  const toggle = (label: string) => act(async () => c.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
  expect(newPassword.type).toBe("password");
  await toggle("Show new password");
  expect(newPassword.type).toBe("text");
  expect(c.querySelector<HTMLInputElement>('[aria-label="Repeat new password"]')!.type).toBe("password");
  await toggle("Hide new password");
  expect(newPassword.type).toBe("password");
  await toggle("Show new password");
  expect(button().disabled).toBe(false);
  await act(async () => button().click());
  expect(env.request).toHaveBeenCalledWith("/auth/password", "POST", {
    currentPassword: "Old-password!2026",
    newPassword: "New12345",
  });
  expect(c.textContent).toContain("Password changed.");
  expect(newPassword.type).toBe("password");
  expect(
    (c.querySelector('[aria-label="New password"]') as HTMLInputElement).value,
  ).toBe("");
});

it("retries only the session check after an acknowledged required change", async () => {
  const check = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(undefined);
  const c = document.createElement("div");
  root = createRoot(c);
  await act(async () => root!.render(<ChangePassword onRequiredChange={check} />));
  for (const input of c.querySelectorAll("input")) {
    await act(async () => {
      input.value = input.getAttribute("aria-label") === "Current password" ? "old-password" : "new-password";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  const click = (title: string) => act(async () => [...c.querySelectorAll("button")].find((b) => b.textContent === title)!.click());
  await click("Change password");
  expect(c.textContent).toContain("Offline");
  expect(c.querySelector("input")).toBeNull();
  await click("Retry session check");
  expect(env.request).toHaveBeenCalledTimes(1);
  expect(check).toHaveBeenCalledTimes(2);
});
