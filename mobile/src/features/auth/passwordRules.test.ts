// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  changePasswordErrors,
  changePasswordProblem,
  newPasswordErrors,
  oldPasswordText,
  passwordError,
  passwordTexts,
  useChangePassword,
} from "./passwordRules";

const env = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../client", () => ({ client: { request: env.request } }));

type Hook = ReturnType<typeof useChangePassword>;
let hook: Hook;
const capture = (value: Hook) => { hook = value; };
function Probe({ check, onHook }: { check?: () => Promise<void>; onHook: (value: Hook) => void }) {
  const value = useChangePassword(check);
  useEffect(() => onHook(value));
  return null;
}
let root: ReturnType<typeof createRoot> | null = null;
async function open(check?: () => Promise<void>) {
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(createElement(Probe, { check, onHook: capture })));
}
async function type(current: string, password: string, repeat: string) {
  await act(async () => {
    hook.setCurrent(current);
    hook.setPassword(password);
    hook.setRepeat(repeat);
  });
}
const submit = () => act(async () => { await hook.submit(); });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.request.mockReset().mockResolvedValue({ ok: true });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
});

it.each([
  ["", passwordTexts.tooShort],
  ["1234567", passwordTexts.tooShort],
  ["12345678", ""],
  // Characters count, not their size.
  ["🔑".repeat(7), passwordTexts.tooShort],
  ["🔑".repeat(8), ""],
  ["a".repeat(256), ""],
  ["a".repeat(257), passwordTexts.tooLong],
  ["🔑".repeat(65), passwordTexts.tooLong],
])("checks the length like the server: case %#", (password, text) => {
  expect(passwordError(password)).toBe(text);
});

it("gives one text under the field it is about", () => {
  expect(newPasswordErrors("tiny", "other")).toEqual({ password: "Use at least 8 characters." });
  expect(newPasswordErrors("long-enough", "other")).toEqual({ repeat: passwordTexts.different });
  expect(newPasswordErrors("long-enough", "long-enough")).toEqual({});
  expect(changePasswordErrors("", "tiny", "tiny")).toEqual({
    current: "Enter your current password.",
    password: "Use at least 8 characters.",
  });
  expect(changePasswordErrors("", "long-enough", "long-enough", true)).toEqual({
    current: "Enter your temporary password.",
  });
  expect(changePasswordErrors("long-enough", "long-enough", "long-enough")).toEqual({
    password: passwordTexts.notNew,
  });
  expect(changePasswordErrors("old", "long-enough", "long-enough")).toEqual({});
});

it("keeps the words of the old pages", () => {
  expect(changePasswordProblem("", "long-enough", "long-enough")).toBe("Enter your current password.");
  expect(changePasswordProblem("old", "long-enough", "other")).toBe("The new passwords do not match.");
  expect(oldPasswordText(newPasswordErrors("a".repeat(257), ""))).toBe("Use at most 256 UTF-8 bytes.");
  expect(oldPasswordText(newPasswordErrors("long-enough", "other"))).toBe("The two passwords do not match.");
  expect(oldPasswordText({})).toBe("");
});

it("sends a good password once and forgets it", async () => {
  await open();
  await submit();
  expect(hook.errors.current).toBe("Enter your current password.");
  expect(env.request).not.toHaveBeenCalled();
  await type("old-password", "new-password", "new-password");
  await act(async () => { void hook.submit(); void hook.submit(); });
  expect(env.request).toHaveBeenCalledTimes(1);
  expect(hook.done).toBe(true);
  expect(hook.errors).toEqual({});
  expect([hook.current, hook.password, hook.repeat]).toEqual(["", "", ""]);
});

it("puts a wrong password under its field and other errors above the button", async () => {
  env.request
    .mockRejectedValueOnce(Object.assign(new Error("Current password is incorrect."), { code: "invalid_password" }))
    .mockRejectedValueOnce(Object.assign(new Error("No answer."), { code: "network" }));
  await open();
  await type("old-password", "new-password", "new-password");
  await submit();
  expect(hook.errors).toEqual({ current: passwordTexts.wrongCurrent });
  expect(hook.formError).toBe("");
  expect(hook.message).toBe("Current password is incorrect.");
  await submit();
  expect(hook.errors).toEqual({});
  expect(hook.formError).toBe("No answer.");
  expect(hook.unreachable).toBe(true);
  expect(hook.password).toBe("new-password");
});

it("checks the session again without sending a saved first password twice", async () => {
  const check = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(undefined);
  await open(check);
  await type("temporary", "new-password", "new-password");
  await submit();
  expect(hook.checkAgain).toBe(true);
  expect(hook.formError).toBe("Offline");
  await submit();
  expect(hook.formError).toBe("");
  expect(env.request).toHaveBeenCalledTimes(1);
  expect(check).toHaveBeenCalledTimes(2);
});
