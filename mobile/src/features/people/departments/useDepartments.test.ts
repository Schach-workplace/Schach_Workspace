// @vitest-environment happy-dom
// U-PEOPLE-03: a department is saved with its version, the planned head is never lost, and what happens after a 409.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeApiError } from "../../../client";
import { peopleDirectory } from "../../../peopleDirectory";
import { reportingLines, useDepartmentForm, type DepartmentFormOptions, type DirectoryRow } from "./useDepartments";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), sent: vi.fn(), typed: false }));
vi.mock("../../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.sent;
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("react-native", () => ({ Platform: { OS: "android" }, StyleSheet: { create: (value: unknown) => value } }));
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

type Hook = ReturnType<typeof useDepartmentForm>;
let hook: Hook;
const capture = (value: Hook) => {
  hook = value;
};
function Probe({ options, onHook }: { options: DepartmentFormOptions; onHook: (value: Hook) => void }) {
  const value = useDepartmentForm(options);
  useEffect(() => onHook(value));
  return null;
}

const department = {
  id: "ops", name: "Operations", headId: "me", version: 2, plannedHeadInvitationId: "i1", plannedHeadEmployeeId: "OPS/20",
};
const invited: any = {
  id: "i1", employeeName: "Asha", employeeId: "OPS/20", email: "asha@example.test", status: "pending", departmentId: "ops",
};
const onDone = vi.fn();
let root: Root;
const open = (change: Partial<DepartmentFormOptions> = {}) =>
  act(async () =>
    root.render(
      createElement(Probe, {
        options: { department, invitations: [invited], incomplete: false, onDone, ...change },
        onHook: capture,
      }),
    ),
  );
const run = (what: () => unknown) => act(async () => void (await what()));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  const me = { id: "me", name: "Rohan", role: "founder", active: true, departmentId: "", employeeId: "", email: "me@example.test" };
  env.w = {
    company: "c", foreground: true, session: { user: { id: "me" } }, policyEpoch: 0,
    work: { readBasis: "b", me, people: [me, { ...me, id: "dev", name: "Dev", role: "member" }], departments: [department] },
    refresh: vi.fn(async () => {}),
  };
  env.request.mockResolvedValue({ id: "ops" });
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

it("keeps the planned head when only the name changes", async () => {
  await open();
  await run(() => hook.setName(" Logistics "));
  await run(() => hook.save());
  expect(env.request).toHaveBeenCalledExactlyOnceWith(
    "/companies/c/departments/ops",
    "PATCH",
    expect.objectContaining({
      name: "Logistics", headId: "me", expectedVersion: 2, plannedHeadEmployeeId: "OPS/20", plannedHeadInvitationId: "i1",
    }),
  );
  expect(onDone).toHaveBeenCalledExactlyOnceWith(true);
});

it("holds a typed department, not an opened one, and lets go before the lists are read again", async () => {
  await open();
  expect(env.typed).toBe(false);
  await run(() => hook.setName("Logistics"));
  expect(env.typed).toBe(true);
  await run(() => hook.save());
  expect(env.sent).toHaveBeenCalledTimes(1);
  expect(env.sent.mock.invocationCallOrder[0]).toBeLessThan(env.w.refresh.mock.invocationCallOrder[0]);
});

it("needs a choice for the planned head when the head changes", async () => {
  await open();
  await run(() => hook.setHead("dev"));
  expect(hook.needsDecision).toBe(true);
  expect(hook.valid).toBe(false);
  await run(() => hook.save());
  expect(env.request).not.toHaveBeenCalled();
  await run(() => hook.setPlan("none"));
  await run(() => hook.save());
  expect(env.request.mock.calls[0][2]).toMatchObject({
    headId: "dev", plannedHeadEmployeeId: "", plannedHeadInvitationId: "",
  });
});

it("changes no head while the invited people are not complete", async () => {
  await open({ incomplete: true });
  await run(() => hook.setName("Logistics"));
  expect(hook.valid).toBe(true);
  await run(() => hook.setHead("dev"));
  await run(() => hook.setPlan("none"));
  expect(hook.valid).toBe(false);
});

it("must load again after somebody else changed the department", async () => {
  env.request.mockRejectedValue(new NativeApiError(409, "version_conflict", "Changed."));
  await open();
  await run(() => hook.setName("Logistics"));
  await run(() => hook.save());
  expect(hook.problem?.kind).toBe("changed");
  await run(() => hook.save());
  expect(env.request).toHaveBeenCalledTimes(1);
  await run(() => hook.refresh());
  expect(onDone).toHaveBeenCalledExactlyOnceWith(false);
});

it("does not know if a lost answer was saved, and shows a refusal in the words of the server", async () => {
  await open({ department: undefined });
  expect(hook.errors.name).toBeTruthy();
  await run(() => hook.setName("Logistics"));
  env.request.mockRejectedValueOnce(new NativeApiError(422, "invalid", "This name is used already."));
  await run(() => hook.save());
  expect(hook.problem).toEqual({ kind: "refused", text: "This name is used already." });
  env.request.mockRejectedValueOnce(new Error("Lost"));
  await run(() => hook.save());
  expect(env.request.mock.calls[1].slice(0, 2)).toEqual(["/companies/c/departments", "POST"]);
  expect(hook.problem?.kind).toBe("unknown");
});

it("puts the people of a department below its planned head, members and invited ones together", () => {
  const { me } = env.w.work;
  const work = {
    ...env.w.work,
    people: [me, { ...me, id: "dev", name: "Dev", role: "member", departmentId: "ops", employeeId: "OPS/22", email: "dev@example.test" }],
  };
  const second = { ...invited, id: "i2", employeeName: "Meera", employeeId: "OPS/21", email: "meera@example.test", status: "expired" };
  const lines = reportingLines(peopleDirectory(work, [invited, second]).rows);
  const below = lines.find(({ people }) => people[0].reportsTo.includes("Asha"));
  expect(below?.people.map(({ id }) => id)).toEqual(["dev", "i2"]);
});

it("puts active and invited people below their manager, and nobody inactive", () => {
  const row = (key: string, managerKey: string, status = "Active") => ({ key, managerKey, status }) as DirectoryRow;
  const lines = reportingLines([row("a", "m"), row("b", "n"), row("c", "m", "Pending"), row("d", "m", "Inactive")]);
  expect(lines.map(({ key, people }) => [key, people.map((one) => one.key)])).toEqual([
    ["m", ["a", "c"]],
    ["n", ["b"]],
  ]);
});
