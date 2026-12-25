// @vitest-environment happy-dom
// U-PEOPLE-06: the requests behind Add person, from PeopleFlows.test.tsx: a corrected check after a refusal, the exact
// same request after a lost answer, and an old answer that comes too late.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { beginAttempt, clearAllBusinessAttempts } from "../../../../../shared/business/attempts";
import { NativeApiError } from "../../../client";
import { useExecutionMutation } from "../../../execution";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn() }));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../../client", () => ({
  client: { endpoint: "https://test.invalid", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));

const PREVIEW = "/people/onboarding/preview";
let root: Root;
let action: ReturnType<typeof useExecutionMutation>;
function Probe({ sources }: { sources?: string[] }) {
  const value = useExecutionMutation("$people-onboard-preview", sources);
  useLayoutEffect(() => {
    action = value;
  });
  return null;
}
const show = (sources?: string[]) => act(async () => root.render(createElement(Probe, { sources })));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  clearAllBusinessAttempts();
  env.request.mockReset();
  env.w = {
    company: "c", session: { user: { id: "me" } }, foreground: true, policyEpoch: 0,
    work: { readBasis: "b", me: { id: "me", role: "founder", departmentId: "", managerId: "", memberAccessEpoch: 1 } },
    refresh: vi.fn(async () => {}),
  };
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it.each([422, 409])("sends the corrected words with a new key after a %s was given up", async (status) => {
  env.request.mockImplementation(async (_path: string, _method: string, body: { name: string }) => {
    if (!body.name) throw new NativeApiError(status, "validation", "Enter a valid name and email.");
    return { id: "check" };
  });
  await show();
  await act(async () => {
    await expect(action.execute(PREVIEW, { name: "", email: "" })).rejects.toThrow("Enter a valid name");
  });
  expect(action.attempt?.payload).toMatchObject({ name: "", email: "" });
  const before = action;
  await act(async () => {
    before.abandon();
    // The page is not drawn between the two, as in useAddPerson.inspect
    await expect(
      before.execute(PREVIEW, { name: "Asha", email: "asha@example.test", expectedPresetVersion: 2 }),
    ).resolves.toMatchObject({ id: "check" });
  });
  const [first, second] = env.request.mock.calls.map((call) => call[2]);
  expect(second).toMatchObject({ name: "Asha", email: "asha@example.test", expectedPresetVersion: 2 });
  expect(second.retryKey).not.toBe(first.retryKey);
  expect(action.attempt).toBeUndefined();
});

it("keeps the words, the key, the address and the sources of a request without an answer", async () => {
  env.request.mockRejectedValue(new Error("Lost"));
  await show(["/task-templates/original"]);
  await act(async () => {
    await expect(
      action.execute(PREVIEW, {
        name: "Original", expectedPresetVersion: 2,
        tasks: [{ templateId: "original", expectedTemplateVersion: 3, expectedProjectVersion: 4 }],
      }),
    ).rejects.toThrow("Lost");
  });
  const original = action.attempt;
  await act(async () => {
    await expect(action.execute(PREVIEW, { name: "Changed", expectedPresetVersion: 9, tasks: [] })).rejects.toThrow("Lost");
  });
  expect(env.request).toHaveBeenCalledTimes(2);
  expect(env.request.mock.calls[1]).toEqual(env.request.mock.calls[0]);
  expect(action.attempt).toBe(original);
  expect(action.attempt?.target?.sources).toEqual(["/task-templates/original"]);
  await act(async () => {
    await expect(action.execute("/people/onboarding/apply", {})).rejects.toThrow("original submitted target");
  });
  expect(env.request).toHaveBeenCalledTimes(2);
});

it.each(["given up", "cleared"])("ignores an old answer after the request was %s, and leaves the newer one alone", async (how) => {
  let answer!: (value: unknown) => void;
  env.request.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  await show();
  const saved = vi.fn();
  let pending!: Promise<unknown>;
  await act(async () => {
    pending = action.execute(PREVIEW, { name: "Old" }, "POST", saved).catch((problem) => problem);
  });
  let newer: unknown;
  await act(async () => {
    if (how === "cleared") clearAllBusinessAttempts();
    else action.abandon();
    newer = beginAttempt(action.scope, { name: "New" }, "new-key", { path: PREVIEW, method: "POST" });
    answer({ id: "old" });
    expect(await pending).toBeInstanceOf(Error);
  });
  expect(saved).not.toHaveBeenCalled();
  expect(action.attempt).toBe(newer);
});
