// @vitest-environment happy-dom
// U-ACCT-02: set up, confirm, turn off, every error with its own text, and that no secret text stays.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { passwordTexts } from "../../auth/passwordRules";
import { twoStepTexts, useTwoStep, type TwoStepOptions, type TwoStepStatus } from "./useTwoStep";

const env = vi.hoisted(() => ({ client: { generation: 1, request: vi.fn() } }));
vi.mock("../../../client", () => ({ client: env.client }));

type Hook = ReturnType<typeof useTwoStep>;
let hook: Hook;
const capture = (value: Hook) => {
  hook = value;
};
function Probe({ options, onHook }: { options: TwoStepOptions; onHook: (value: Hook) => void }) {
  const value = useTwoStep(options);
  useEffect(() => onHook(value));
  return null;
}

let root: Root;
let status: TwoStepStatus;
let answers: Record<string, () => Promise<unknown>>;
const refusal = (code: string) => () => Promise.reject(Object.assign(new Error("Words of the server."), { code }));
const open = (change: Partial<TwoStepOptions> = {}) =>
  act(async () =>
    root.render(
      createElement(Probe, { options: { userId: "u", scope: "1", foreground: true, ...change }, onHook: capture }),
    ),
  );
const type = (values: { password?: string; code?: string }) =>
  act(async () => {
    if (values.password !== undefined) hook.setPassword(values.password);
    if (values.code !== undefined) hook.setCode(values.code);
  });
const run = (work: () => Promise<unknown>) => act(async () => void (await work()));
const setUp = async () => {
  await type({ password: "synthetic" });
  await run(() => hook.setUp());
};
const sent = () => env.client.request.mock.calls.filter(([, method]) => method === "POST");
const secrets = () => [hook.password, hook.code, hook.secret, hook.uri, ...hook.recoveryCodes].join("");

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  env.client.generation = 1;
  status = { enabled: false, configured: true };
  answers = {
    "/auth/mfa": async () => status,
    "/auth/mfa/setup": async () => ({ secret: "FICTIONALKEY", uri: "otpauth://totp/fictional" }),
    "/auth/mfa/confirm": async () => ({ recoveryCodes: ["fictional-one", "fictional-two"] }),
    "/auth/mfa/disable": async () => ({ ok: true }),
  };
  env.client.request.mockReset().mockImplementation((path: string) => answers[path]());
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("sets it up with the password, confirms the first code and gives the recovery codes", async () => {
  await open();
  await setUp();
  expect(sent()).toEqual([["/auth/mfa/setup", "POST", { password: "synthetic" }]]);
  expect(hook).toMatchObject({ secret: "FICTIONALKEY", uri: "otpauth://totp/fictional", password: "", settingUp: true });
  await type({ code: "001 234 9" });
  expect(hook.code).toBe("001234");
  await run(() => hook.confirm());
  expect(sent()[1]).toEqual(["/auth/mfa/confirm", "POST", { code: "001234" }]);
  expect(hook).toMatchObject({
    secret: "", uri: "", code: "", settingUp: false, codesLost: false,
    recoveryCodes: ["fictional-one", "fictional-two"], status: { enabled: true },
  });
  await act(async () => hook.codesSaved());
  expect(secrets()).toBe("");
});

it("turns it off with the password and a code, or with a recovery code", async () => {
  status = { enabled: true, configured: true };
  await open();
  await type({ password: "synthetic", code: "123456" });
  await run(() => hook.turnOff());
  expect(sent()[0]).toEqual(["/auth/mfa/disable", "POST", { password: "synthetic", code: "123456" }]);
  expect(hook.status?.enabled).toBe(false);
  expect(secrets()).toBe("");

  await act(async () => hook.readAgain());
  await act(async () => hook.changeRecovery(true));
  await type({ password: "synthetic", code: " ABCD ef01 " });
  await run(() => hook.turnOff());
  expect(sent()[1]).toEqual(["/auth/mfa/disable", "POST", { password: "synthetic", recoveryCode: "abcdef01" }]);
});

it("marks missing fields and sends nothing", async () => {
  await open();
  await run(() => hook.setUp());
  expect(hook.errors).toEqual({ password: passwordTexts.noCurrent });
  await run(() => hook.confirm());
  expect(hook.errors).toEqual({ code: twoStepTexts.noCode });
  await act(async () => void hook.readyToTurnOff());
  expect(hook.errors).toEqual({ password: passwordTexts.noCurrent, code: twoStepTexts.noCode });
  expect(sent()).toEqual([]);
});

describe("errors of the server", () => {
  it.each([
    ["invalid_password", { password: twoStepTexts.wrongPassword }, ""],
    ["too_many_attempts", {}, twoStepTexts.tooManyTries],
    ["mfa_unconfigured", {}, twoStepTexts.notSetUp],
    ["network", {}, twoStepTexts.network],
    ["something_else", {}, "Words of the server."],
  ])("%s at the set-up", async (code, errors, form) => {
    answers["/auth/mfa/setup"] = refusal(code);
    await open();
    await setUp();
    expect(hook.errors).toEqual(errors);
    expect(hook.formError).toBe(form);
    expect(hook.secret).toBe("");
    expect(hook.settingUp).toBe(false);
  });

  it("clears a wrong code and keeps the key", async () => {
    answers["/auth/mfa/confirm"] = refusal("invalid_mfa");
    await open();
    await setUp();
    await type({ code: "123456" });
    await run(() => hook.confirm());
    expect(hook.errors).toEqual({ code: twoStepTexts.wrongCode });
    expect(hook).toMatchObject({ code: "", secret: "FICTIONALKEY" });
  });

  it("reads the status again when the answer to the first code got lost, and says that the codes are gone", async () => {
    answers["/auth/mfa/confirm"] = refusal("not_found");
    await open();
    await setUp();
    await type({ code: "123456" });
    status = { enabled: true, configured: true };
    await run(() => hook.confirm());
    expect(hook).toMatchObject({ status: { enabled: true }, settingUp: false, codesLost: true });
    expect(secrets()).toBe("");
  });

  it("tells a failed read apart and reads again", async () => {
    answers["/auth/mfa"] = refusal("network");
    await open();
    expect(hook.status).toBeUndefined();
    expect(hook.loadError).toBeInstanceOf(Error);
    answers["/auth/mfa"] = async () => status;
    await act(async () => hook.readAgain());
    expect(hook.status).toEqual(status);
  });
});

describe("the scope changes", () => {
  it("clears the key in the background, and the first code still works after it", async () => {
    await open();
    await setUp();
    await type({ code: "123" });
    await open({ scope: "2", foreground: false });
    expect(secrets()).toBe("");
    await open({ scope: "3" });
    expect(hook).toMatchObject({ settingUp: true, secret: "", status });
    await type({ code: "123456" });
    await run(() => hook.confirm());
    expect(hook.recoveryCodes).toHaveLength(2);
  });

  it("clears open recovery codes and says so", async () => {
    await open();
    await setUp();
    await type({ code: "123456" });
    await run(() => hook.confirm());
    status = { enabled: true, configured: true };
    await open({ scope: "2", foreground: false });
    expect(secrets()).toBe("");
    await open({ scope: "3" });
    expect(hook.codesLost).toBe(true);
  });

  it("forgets everything for another person and does not use a late answer", async () => {
    let late = (_value: unknown) => {};
    await open();
    answers["/auth/mfa/setup"] = () => new Promise((resolve) => { late = resolve; });
    await type({ password: "synthetic" });
    await act(async () => void hook.setUp());
    await open({ scope: "2", userId: "other" });
    await act(async () => late({ secret: "FICTIONALKEY", uri: "" }));
    expect(secrets()).toBe("");
    expect(hook.settingUp).toBe(false);
  });
});

it("sends one request at a time", async () => {
  answers["/auth/mfa/setup"] = () => new Promise(() => {});
  await open();
  await type({ password: "synthetic" });
  await act(async () => {
    void hook.setUp();
    void hook.setUp();
  });
  expect(hook.busy).toBe(true);
  expect(sent()).toHaveLength(1);
});
