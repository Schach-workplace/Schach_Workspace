// @vitest-environment happy-dom
// U-PROJ-02: a new project after a lost answer, what the form needs, and who can be chosen.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { clearAllDrafts } from "../../conversationDrafts";
import type { WorkData } from "../shell/workspaceTypes";
import { useProjectForm, type ProjectDraft } from "./useProjectForm";

type Form = ReturnType<typeof useProjectForm>;
const env = vi.hoisted(() => ({
  client: { endpoint: "https://work.example.test", generation: 1, request: vi.fn() },
  w: {} as Record<string, unknown>,
  sent: vi.fn(),
  typed: vi.fn(),
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../../client", () => ({
  client: env.client,
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../../feedback", () => ({ useFeedback: () => () => {} }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed(typed);
    return env.sent;
  },
}));

const person = (id: string, role: string, departmentId: string) => ({ id, name: id, role, departmentId, managerId: "", active: true });
const workOf = (role: string) => {
  const me = person("me", role, "eng");
  return {
    readBasis: "one",
    me,
    company: { id: "c", timezone: "Asia/Kolkata" },
    people: [me, person("meera", "member", "eng"), person("neha", "head", "sales")],
    departments: [{ id: "eng", name: "Engineering" }, { id: "sales", name: "Sales" }],
    tasks: [],
  } as unknown as WorkData;
};

let form: Form;
let root: Root;
const created = vi.fn();
const capture = (value: Form) => {
  form = value;
};
function Probe({ work, onForm }: { work: WorkData; onForm: (value: Form) => void }) {
  const value = useProjectForm(work, created);
  useEffect(() => onForm(value));
  return null;
}
const open = (role = "founder") => {
  const work = workOf(role);
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, session: { user: { id: "me" } }, work,
    refresh: vi.fn(async () => {}),
  };
  return act(async () => root.render(createElement(Probe, { work, onForm: capture })));
};
const set = (values: Partial<ProjectDraft>) => act(async () => form.set(values));
const submit = () => act(async () => form.submit());

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.client.request.mockReset().mockResolvedValue({ id: "new" });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearAllBusinessAttempts();
  clearAllDrafts();
});

it("sends the same data with the same key after a lost answer", async () => {
  env.client.request.mockRejectedValueOnce(new Error("Connection interrupted"));
  await open();
  await set({ name: "  Handover ", memberIds: ["meera"] });
  await submit();
  expect(form.action.attempt).toBeTruthy();
  expect(created).not.toHaveBeenCalled();
  // Nothing changes while nobody knows the result
  await set({ name: "Another name" });
  expect(form.draft.name).toBe("  Handover ");
  await submit();
  const [first, second] = env.client.request.mock.calls;
  expect(second).toEqual(first);
  expect(first).toEqual([
    "/companies/c/projects", "POST",
    expect.objectContaining({ name: "Handover", ownerId: "me", memberIds: ["meera"], retryKey: expect.any(String) }),
  ]);
  expect(created.mock.calls).toEqual([["new"]]);
  expect(env.sent).toHaveBeenCalledOnce();
  expect(form.draft.name).toBe("");
});

it("gives the form back with its text when the unknown result is discarded", async () => {
  env.client.request.mockRejectedValueOnce(new Error("Connection interrupted"));
  await open();
  await set({ name: "Handover" });
  await submit();
  expect(form.locked).toBe(true);
  await act(async () => form.action.abandon());
  expect(form.locked).toBe(false);
  expect(form.draft.name).toBe("Handover");
  await set({ name: "Handover north" });
  expect(form.draft.name).toBe("Handover north");
});

it("sends once for two taps", async () => {
  await open();
  await set({ name: "Handover" });
  await act(async () => void (await Promise.all([form.submit(), form.submit()])));
  expect(env.client.request).toHaveBeenCalledOnce();
  expect(created).toHaveBeenCalledOnce();
});

it("says what is typed, and what is still not right", async () => {
  await open();
  expect(env.typed).toHaveBeenLastCalledWith(false);
  expect(form.valid).toBe(false);
  await set({ name: "Handover" });
  expect(env.typed).toHaveBeenLastCalledWith(true);
  expect(form.valid).toBe(true);
  for (const [wrong, right] of [
    [{ name: "x".repeat(161) }, { name: "Handover" }],
    [{ description: "x".repeat(8001) }, { description: "" }],
    [{ ownerId: "" }, { ownerId: "me" }],
    [{ taskOwnerPolicy: "fixed" }, { defaultTaskOwnerId: "meera" }],
    [{ defaultRequiresApproval: true }, { defaultReviewerId: "neha" }],
  ] satisfies [Partial<ProjectDraft>, Partial<ProjectDraft>][]) {
    await set(wrong);
    expect(form.valid, JSON.stringify(wrong).slice(0, 40)).toBe(false);
    await set(right);
    expect(form.valid).toBe(true);
  }
  expect(form.independentOf).toBe("meera");
});

it("does not send a fixed person who is not used any more", async () => {
  await open();
  await set({ name: "Handover", taskOwnerPolicy: "fixed", defaultTaskOwnerId: "meera" });
  await set({ taskOwnerPolicy: "actor" });
  await submit();
  expect(env.client.request.mock.calls[0][2]).toMatchObject({ taskOwnerPolicy: "actor", defaultTaskOwnerId: "" });
});

it("lets a head choose only the own department and its people", async () => {
  await open("head");
  expect(form.people.map(({ id }) => id)).toEqual(["me", "meera"]);
  expect(form.departments.map(({ id }) => id)).toEqual(["eng"]);
  expect(form.departmentRequired).toBe(true);
  await set({ name: "Handover", departmentId: "" });
  expect(form.valid).toBe(false);
});
