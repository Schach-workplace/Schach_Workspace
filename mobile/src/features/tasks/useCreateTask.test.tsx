// @vitest-environment happy-dom
// M4-T01.1: what the new task form does. Most of it is never making a second task: a double tap, a lost answer, a
// closed page, a late "no" of the server.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { NativeApiError } from "../../client";
import type { TaskCreateDraft } from "../../taskCreateModel";
import { keptForms } from "../shell/keepForm";
import type { WorkData } from "../shell/workspaceTypes";
import { TASK_FORM, useCreateTask, type CreateAnswer, type CreateTask } from "./useCreateTask";

const env = vi.hoisted(() => ({
  client: { endpoint: "https://work.example.test", generation: 1, request: vi.fn() },
  w: {} as Record<string, unknown>,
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
vi.mock("../../Workspace", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

const person = (id: string, role: string, departmentId: string, managerId = "") => ({
  id, name: id, title: "", role, departmentId, managerId, active: true,
});
const me = person("me", "founder", "design", "boss");
const work = {
  readBasis: "one",
  me,
  company: { id: "c", timezone: "Asia/Kolkata" },
  people: [me, person("boss", "head", "design"), person("dev", "member", "site", "me")],
  departments: [{ id: "design", name: "Design" }, { id: "site", name: "Site" }, { id: "ops", name: "Operations" }],
  projects: [{ id: "p1", name: "Phoenix" }, { id: "p2", name: "Research" }],
  tasks: [],
} as unknown as WorkData;
const fixed = {
  id: "p1", version: 4, taskOwnerPolicy: "fixed", defaultTaskOwnerId: "dev", defaultReviewerId: "me", defaultRequiresApproval: true,
};
const free = { id: "p2", version: 1, taskOwnerPolicy: "actor" };

let form: CreateTask;
const failed = vi.fn<(tryAgain: () => void) => void>();
const prefilled = vi.fn();
const capture = (value: CreateTask) => {
  form = value;
};
function Probe({ project, onForm }: { project?: string; onForm: (value: CreateTask) => void }) {
  const value = useCreateTask({ work, project, prefilled: false, onPrefilled: prefilled, onProjectFailed: failed });
  useEffect(() => onForm(value));
  return null;
}
let root: Root;
const open = (project?: string) => {
  root = createRoot(document.createElement("div"));
  return act(async () => root.render(createElement(Probe, { project, onForm: capture })));
};
const close = () => act(async () => root.unmount());
const change = (values: Partial<TaskCreateDraft>) => act(async () => form.update(values));
const fillIn = () => change({ title: "Check the pour", dueDate: "2026-12-31" });
async function create(options?: { again?: boolean }) {
  let answer: CreateAnswer | null = null;
  await act(async () => {
    answer = await form.create(options);
  });
  return answer as CreateAnswer | null;
}
const posts = () => env.client.request.mock.calls.filter(([, method]) => method === "POST").map(([, , body]) => body);
const lost = () => new NativeApiError(0, "network", "Cannot reach the server.");

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T12:00:00Z") });
  vi.clearAllMocks();
  env.client.generation = 1;
  env.client.request.mockReset().mockResolvedValue({ id: "new" });
  env.w = { company: "c", foreground: true, policyEpoch: 1, session: { user: { id: "me" } }, work };
  await open();
});
afterEach(async () => {
  await close();
  vi.useRealTimers();
  clearAllBusinessAttempts();
  keptForms.clear();
});

describe("never two tasks", () => {
  it("sends once for two taps, and the form is empty after it", async () => {
    await fillIn();
    let release: (value: unknown) => void = () => {};
    env.client.request.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    let both: Promise<unknown> = Promise.resolve();
    await act(async () => {
      both = Promise.all([form.create(), form.create()]);
    });
    expect(form.busy).toBe(true);
    await act(async () => {
      release({ id: "new" });
      expect(await both).toEqual([{ kind: "created" }, null]);
    });
    expect(posts()).toHaveLength(1);
    expect(posts()[0]).toMatchObject({ title: "Check the pour", dueDate: "2026-12-31", retryKey: expect.any(String) });
    expect(form.draft.title).toBe("");
    expect(keptForms.has(TASK_FORM)).toBe(false);
  });

  it("sends the same values with the same key after a lost answer, also when the page was closed", async () => {
    await fillIn();
    env.client.request.mockRejectedValueOnce(lost());
    expect(await create()).toEqual({ kind: "lost", detail: undefined });
    expect(form).toMatchObject({ lost: true, locked: true });
    await change({ title: "Another title" });
    expect(form.draft.title).toBe("Check the pour");
    await close();
    await open();
    expect(form).toMatchObject({ lost: true, draft: { title: "Check the pour" } });
    expect(await create({ again: true })).toEqual({ kind: "created" });
    expect(posts()[1]).toEqual(posts()[0]);
    expect(form).toMatchObject({ lost: false, draft: { title: "" } });
  });

  it.each([0, 408, 500, 502, 504])("does not know after status %i", async (status) => {
    await fillIn();
    env.client.request.mockRejectedValueOnce(new NativeApiError(status, "x", "No answer."));
    expect(await create()).toMatchObject({ kind: "lost" });
    expect(form.lost).toBe(true);
  });

  it.each([400, 403, 422])("is free again after a clear no with status %i, and keeps the text", async (status) => {
    await fillIn();
    env.client.request.mockRejectedValueOnce(new NativeApiError(status, "x", "Choose an active reviewer."));
    expect(await create()).toMatchObject({
      kind: "refused",
      message: { kind: "failed", title: "Task not created", detail: "Choose an active reviewer." },
    });
    expect(form).toMatchObject({ locked: false, draft: { title: "Check the pour" } });
    expect(await create()).toEqual({ kind: "created" });
    expect(posts()[1].retryKey).not.toBe(posts()[0].retryKey);
  });

  it("does not trust a no after a lost answer: the task can be there", async () => {
    await fillIn();
    env.client.request.mockRejectedValueOnce(lost()).mockRejectedValueOnce(new NativeApiError(422, "x", "No."));
    await create();
    expect(await create({ again: true })).toEqual({ kind: "lost", detail: "No." });
    expect(await create({ again: true })).toEqual({ kind: "created" });
    expect(new Set(posts().map(({ retryKey }) => retryKey)).size).toBe(1);
  });

  it("does nothing for an old Try again after the person started a new task", async () => {
    await fillIn();
    env.client.request.mockRejectedValueOnce(lost());
    await create();
    await act(async () => form.startAgain());
    expect(form).toMatchObject({ lost: false, draft: { title: "Check the pour" } });
    expect(await create({ again: true })).toBeNull();
    expect(posts()).toHaveLength(1);
  });

  it("an answer that comes after the page was closed does not empty a newer form", async () => {
    await fillIn();
    let release: (value: unknown) => void = () => {};
    env.client.request.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    await act(async () => void form.create());
    await close();
    await open();
    await act(async () => release({ id: "new" }));
    expect(form).toMatchObject({ locked: false, draft: { title: "" } });
    await change({ title: "The next one" });
    expect(form.draft.title).toBe("The next one");
    expect(posts()).toHaveLength(1);
  });

  it("says nothing about a task of another company", async () => {
    await fillIn();
    env.client.request.mockImplementation(async () => {
      env.client.generation++;
      return { id: "new" };
    });
    expect(await create()).toBeNull();
  });
});

it("sends nothing while something is missing", async () => {
  expect(await create()).toBeNull();
  await change({ title: "Only a title" });
  expect(await create()).toBeNull();
  await change({ dueDate: "2026-12-23" });
  expect(await create()).toBeNull();
  expect(posts()).toEqual([]);
});

it("keeps what was typed while the page is closed, until it is thrown away", async () => {
  expect(form.changed).toBe(false);
  expect(keptForms.has(TASK_FORM)).toBe(false);
  await change({ title: "Half a title" });
  expect(form.changed).toBe(true);
  await close();
  await open();
  expect(form.draft.title).toBe("Half a title");
  await act(async () => form.discard());
  expect(form.draft.title).toBe("");
  expect(keptForms.has(TASK_FORM)).toBe(false);
});

it("fills department and reviewer from the owner, and leaves what the person chose", async () => {
  expect(form.draft).toMatchObject({ ownerId: "me", departmentId: "design", reviewerId: "boss", requiresApproval: true });
  await act(async () => form.chooseOwner("dev"));
  expect(form.draft).toMatchObject({ ownerId: "dev", departmentId: "site", reviewerId: "me" });
  await act(async () => form.assign({ departmentId: "ops" }));
  await act(async () => form.chooseOwner("me"));
  expect(form.draft).toMatchObject({ ownerId: "me", departmentId: "ops", reviewerId: "boss" });
});

it("never sends the owner as the reviewer", async () => {
  await fillIn();
  await act(async () => form.assign({ reviewerId: "dev", requiresApproval: true }));
  await act(async () => form.chooseOwner("dev"));
  expect(form.problems.map(({ field }) => field)).toEqual(["reviewer"]);
  expect(await create()).toBeNull();
});

describe("projects", () => {
  it("opens with the project of the page and what it sets, and does not call that a change", async () => {
    await close();
    env.client.request.mockResolvedValueOnce({ project: fixed });
    await open("p1");
    expect(env.client.request).toHaveBeenCalledWith("/companies/c/projects/p1");
    expect(form.draft).toMatchObject({ projectId: "p1", ownerId: "dev", reviewerId: "me", requiresApproval: true });
    expect(form.changed).toBe(false);
    expect(prefilled).toHaveBeenCalledOnce();
  });

  it("gives back the old values without the project, but keeps the choices of the person", async () => {
    await fillIn();
    env.client.request
      .mockResolvedValueOnce({ project: fixed })
      .mockResolvedValueOnce({ project: free })
      .mockResolvedValueOnce({ project: fixed });
    await act(async () => form.chooseProject("p1"));
    expect(form.draft).toMatchObject({ ownerId: "dev", departmentId: "site" });
    await act(async () => form.chooseProject("p2"));
    expect(form.draft).toMatchObject({ ownerId: "me", departmentId: "design" });
    await act(async () => form.chooseProject("p1"));
    await act(async () => form.assign({ departmentId: "ops" }));
    await act(async () => form.chooseProject(""));
    expect(form.draft).toMatchObject({ projectId: "", ownerId: "me", reviewerId: "boss", departmentId: "ops" });
  });

  it("uses the last choice when the answers come in another order", async () => {
    const answers: ((value: unknown) => void)[] = [];
    env.client.request.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    await act(async () => form.chooseProject("p1"));
    await act(async () => form.chooseProject("p2"));
    await act(async () => answers[1]({ project: free }));
    await act(async () => answers[0]({ project: fixed }));
    expect(form.draft.projectId).toBe("p2");
    expect(form.loadingProject).toBe("");
  });

  it("keeps the reviewer and the approval of the project when the owner changes", async () => {
    env.client.request.mockResolvedValueOnce({ project: fixed });
    await act(async () => form.chooseProject("p1"));
    await act(async () => form.chooseOwner("boss"));
    expect(form.draft).toMatchObject({ projectId: "p1", ownerId: "boss", reviewerId: "me", requiresApproval: true });
  });

  it("asks for the rules of the project again when the form comes back with its kept words", async () => {
    env.client.request.mockResolvedValue({ project: fixed });
    await act(async () => form.chooseProject("p1"));
    await close();
    await open();
    await act(async () => form.chooseOwner("boss"));
    expect(form.draft).toMatchObject({ projectId: "p1", ownerId: "boss", reviewerId: "me", requiresApproval: true });
  });

  it("sends nothing while a project loads, and offers to load it again", async () => {
    await fillIn();
    let refuse: (error: Error) => void = () => {};
    env.client.request.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
    await act(async () => form.chooseProject("p1"));
    expect(form.loadingProject).toBe("p1");
    expect(await create()).toBeNull();
    await act(async () => refuse(lost()));
    expect(form.draft.projectId).toBe("");
    env.client.request.mockResolvedValueOnce({ project: fixed });
    await act(async () => failed.mock.calls[0][0]());
    expect(form.draft.projectId).toBe("p1");
  });
});
