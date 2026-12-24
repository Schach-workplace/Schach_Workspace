// @vitest-environment happy-dom
// U-ACCT-03: the email change: ask for a code, confirm it, and every error with its own text.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { passwordTexts } from "../auth/passwordRules";
import { emailTexts, useChangeEmail, type ChangeEmailOptions, type EmailStatus } from "./useChangeEmail";

const env = vi.hoisted(() => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../client", () => ({ client: env.client }));

type Hook = ReturnType<typeof useChangeEmail>;
let hook: Hook;
const capture = (value: Hook) => {
  hook = value;
};
function Probe({ options, onHook }: { options: ChangeEmailOptions; onHook: (value: Hook) => void }) {
  const value = useChangeEmail(options);
  useEffect(() => onHook(value));
  return null;
}

let root: Root;
let status: EmailStatus;
let answer: () => Promise<unknown>;
const onChanged = vi.fn(async () => {});
const refuse = (code: string, message = "Words of the server.") => {
  answer = () => Promise.reject(Object.assign(new Error(message), { code }));
};
const open = (change: Partial<ChangeEmailOptions> = {}) =>
  act(async () =>
    root.render(
      createElement(Probe, {
        options: { userId: "u", company: "c", foreground: true, onChanged, ...change },
        onHook: capture,
      }),
    ),
  );
const ask = async (email = " new@example.test ", password = "synthetic") => {
  await act(async () => {
    hook.setEmail(email);
    hook.setPassword(password);
  });
  await act(async () => hook.submit());
};
const confirm = async (code = "001234") => {
  await act(async () => hook.setCode(code));
  await act(async () => hook.submit());
};
const sent = () => env.client.request.mock.calls.filter(([, method]) => method === "POST");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.client.generation = 1;
  status = { enabled: true, mailAvailable: true };
  answer = async () => ({ pendingEmail: "new@example.test", email: "new@example.test" });
  env.client.request.mockReset().mockImplementation((path: string) =>
    path === "/auth/email" ? Promise.resolve(status) : answer());
  onChanged.mockReset().mockResolvedValue(undefined);
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

describe("the two steps", () => {
  it("asks for a code, confirms it and reads the account again", async () => {
    await open();
    await ask();
    expect(sent()).toEqual([
      ["/auth/email/request", "POST",
        { expectedUserId: "u", companyId: "c", email: "new@example.test", currentPassword: "synthetic" }],
    ]);
    expect(hook.status?.pendingEmail).toBe("new@example.test");
    expect(hook.password).toBe("");
    await confirm("00 12-34");
    expect(sent()[1]).toEqual(["/auth/email/confirm", "POST", { expectedUserId: "u", code: "001234" }]);
    expect(hook.saved).toBe("new@example.test");
    expect(hook.code).toBe("");
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("opens step 2 when a code is still waiting, and can go back to step 1", async () => {
    status = { ...status, pendingEmail: "waiting@example.test" };
    await open();
    expect(hook.status?.pendingEmail).toBe("waiting@example.test");
    await act(async () => hook.startAgain());
    expect(hook.status?.pendingEmail).toBeUndefined();
    expect(hook.email).toBe("waiting@example.test");
  });

  it("sends one request for two taps", async () => {
    await open();
    await act(async () => {
      hook.setEmail("new@example.test");
      hook.setPassword("synthetic");
    });
    await act(async () => {
      void hook.submit();
      void hook.submit();
    });
    expect(sent()).toHaveLength(1);
  });

  it("says that the email is changed when only reading the account again fails", async () => {
    status = { ...status, pendingEmail: "new@example.test" };
    onChanged.mockRejectedValue(new Error("Offline"));
    await open();
    await confirm();
    expect(hook.saved).toBe("new@example.test");
    expect(hook.formError).toContain("Email changed.");
  });
});

describe("nothing is sent", () => {
  it("with an empty field: the text stands under it", async () => {
    await open();
    await ask(" ", "");
    expect(hook.errors).toEqual({ email: emailTexts.noEmail, password: passwordTexts.noCurrent });
    status = { ...status, pendingEmail: "new@example.test" };
    await act(async () => hook.readAgain());
    await confirm("123");
    expect(hook.errors).toEqual({ code: emailTexts.noCode });
    expect(sent()).toEqual([]);
  });

  it("when the server cannot send mail", async () => {
    status = { enabled: true, mailAvailable: false };
    await open();
    await ask();
    expect(hook.formError).toBe(emailTexts.noMail);
    expect(sent()).toEqual([]);
  });

  it.each<[string, () => Promise<void>]>([
    ["email changes are switched off", async () => {
      status = { enabled: false, mailAvailable: true };
      await open();
    }],
    ["the access is not checked", () => open({ foreground: false })],
    ["nobody is signed in", () => open({ userId: undefined })],
    ["another person or server came meanwhile", async () => {
      await open();
      env.client.generation = 2;
    }],
  ])("when %s", async (_why, start) => {
    await start();
    // Directly: another render would take the new generation
    await act(async () => hook.submit());
    expect(sent()).toEqual([]);
    expect(hook.errors).toEqual({});
  });
});

describe("errors of the server", () => {
  it.each([
    ["invalid_password", { password: passwordTexts.wrongCurrent }, ""],
    ["email_unavailable", { email: emailTexts.used }, ""],
    ["email_delivery_unavailable", {}, emailTexts.noMail],
    ["email_change_disabled", {}, emailTexts.switchedOff],
    ["too_many_attempts", {}, emailTexts.tooManyTries],
    ["something_else", {}, "Words of the server."],
  ])("step 1, %s", async (code, errors, form) => {
    refuse(code);
    await open();
    await ask();
    expect(hook.errors).toEqual(errors);
    expect(hook.formError).toBe(form);
    expect(hook.message).toBe("Words of the server.");
    expect(hook.password).toBe("");
    expect(hook.email).toBe(" new@example.test ");
    expect(hook.status?.enabled).toBe(code !== "email_change_disabled");
  });

  it.each([
    ["email_code_invalid", { code: emailTexts.wrongCode }, "", true],
    ["email_code_attempts_exceeded", {}, emailTexts.tooManyCodes, false],
    ["email_unavailable", { email: emailTexts.used }, "", false],
    ["too_many_attempts", {}, emailTexts.tooManyTries, true],
  ])("step 2, %s", async (code, errors, form, stays) => {
    status = { ...status, pendingEmail: "new@example.test" };
    refuse(code);
    await open();
    await confirm();
    expect(hook.errors).toEqual(errors);
    expect(hook.formError).toBe(form);
    expect(hook.code).toBe("");
    // Too many wrong codes, or a used address: back to step 1
    expect(!!hook.status?.pendingEmail).toBe(stays);
  });

  it("reads the status again after it failed", async () => {
    env.client.request.mockRejectedValueOnce(new Error("No answer."));
    await open();
    expect(hook.status).toBeUndefined();
    expect(hook.message).toBe("No answer.");
    await act(async () => hook.readAgain());
    expect(hook.status).toEqual(status);
    expect(hook.message).toBe("");
  });
});
