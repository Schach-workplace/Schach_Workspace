// @vitest-environment happy-dom
// M6-T04.1: what is missing, the limits of the server, one goal only after a lost answer, and a conflict that keeps the
// typed words. The cases of the old form come from PlanningGoals.test.tsx.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../businessAttempts";
import { NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import { useGoalForm, type GoalFields, type GoalSaved } from "./useGoalForm";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), typed: false, letGo: vi.fn() }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://owned.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../shell/unsavedForm", () => ({
  useUnsavedForm: (typed: boolean) => {
    env.typed = typed;
    return env.letGo;
  },
}));

const goal: any = {
  id: "quality", version: 7, name: "Reduce rework", description: "Share of all parts.", ownerId: "vikram",
  departmentId: "d", unit: "%", baseline: 8, target: 3, current: 4.8, dueDate: "2027-01-09", taskIds: ["t", "hidden"],
};
const NEW: Partial<GoalFields> = {
  name: " More partners ", unit: "partners", baseline: "0", target: "1,200", dueDate: "2027-03-31", taskIds: ["t"],
  value: "0", measurementReason: "The list of partners",
};

let root: Root;
let form: ReturnType<typeof useGoalForm>;
let answer: GoalSaved;
function Harness({ goal: newest }: { goal?: any }) {
  const now = useGoalForm({ goal: newest, work: env.w.work, zone: "Asia/Kolkata" });
  useLayoutEffect(() => {
    form = now;
  });
  return null;
}
const run = (step: () => unknown = () => {}) =>
  act(async () => {
    await step();
  });
const show = (newest?: any) => run(() => root.render(createElement(Harness, { goal: newest })));
const save = () => run(async () => (answer = await form.save()));
const set = (patch: Partial<GoalFields>) => run(() => form.set(patch));
const sent = () => env.request.mock.calls.filter(([, method]) => method).map(([path, method, body]) => ({ path, method, body }));
const places = () => form.problems.map((one) => one.place);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:20Z"), toFake: ["Date"] });
  clearAllBusinessAttempts();
  clearAllDrafts();
  env.request.mockReset();
  env.request.mockResolvedValue({ id: "made" });
  env.letGo.mockReset();
  env.w = {
    company: "co", session: { user: { id: "vikram" } }, foreground: true, refresh: vi.fn(async () => {}),
    work: { me: { id: "vikram", role: "founder", departmentId: "", managerId: "", memberAccessEpoch: 4 } },
  };
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("what is missing", () => {
  it("names every missing field of a new goal in the order of the page, and sends nothing", async () => {
    await show();
    expect(places()).toEqual(["name", "baseline", "target", "due", "value", "source"]);
    await save();
    expect(answer).toBeNull();
    expect(sent()).toEqual([]);
  });

  it("never takes an empty value for zero", async () => {
    await show();
    await set({ ...NEW, value: " " });
    expect(places()).toEqual(["value"]);
    await set({ value: "0" });
    expect(places()).toEqual([]);
  });

  it("stops what the server refuses", async () => {
    await show();
    await set({ ...NEW, name: "ब".repeat(54), unit: "x".repeat(61), measureName: "m".repeat(61), target: "0" });
    expect(places()).toEqual(["name", "unit", "measureName", "target"]);
    expect(form.problems.at(-1)?.text).toBe("Start and target cannot be the same number.");
    await set({ ...NEW, measureName: "", target: "many", taskIds: Array.from({ length: 501 }, (_, at) => `t${at}`), time: "23:59" });
    expect(places()).toEqual(["target", "tasks", "when"]);
  });

  it("gives a head the own department, and asks for it", async () => {
    env.w.work.me = { ...env.w.work.me, role: "head", departmentId: "d" };
    await show();
    expect(form.fields.departmentId).toBe("d");
    await set({ departmentId: "" });
    expect(places()).toContain("department");
  });

  it("says which way is better", async () => {
    await show();
    expect(form.direction).toBe("");
    await set({ baseline: "8", target: "3" });
    expect(form.direction).toBe("Lower is better for this goal.");
    await set({ target: "9" });
    expect(form.direction).toBe("Higher is better for this goal.");
  });
});

describe("a new goal", () => {
  it("sends the first result with it, and no short name when it is empty", async () => {
    await show();
    expect(env.typed).toBe(false);
    await set(NEW);
    // The page asks before it closes, until the words are sent
    expect(env.typed).toBe(true);
    expect(env.letGo).not.toHaveBeenCalled();
    await save();
    expect(env.letGo).toHaveBeenCalled();
    expect(env.typed).toBe(false);
    expect(answer).toEqual({ kind: "saved", id: "made" });
    expect(sent()).toEqual([
      {
        path: "/companies/co/goals",
        method: "POST",
        body: {
          name: "More partners", description: "", ownerId: "vikram", departmentId: "", unit: "partners", baseline: 0,
          target: 1200, dueDate: "2027-03-31", taskIds: ["t"], retryKey: expect.any(String),
          initialMeasurement: {
            value: 0, effectiveAt: "2026-12-24T12:00:00.000Z", reason: "The list of partners", evidence: [],
          },
        },
      },
    ]);
    expect(form.typed).toBe(false);
  });

  it("sends the same goal again after a lost answer, never a second one", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(0, "network", "No answer"));
    await show();
    await set(NEW);
    await save();
    expect(answer).toEqual({ kind: "lost" });
    expect(form.unknown).toBe(true);
    await set({ name: "Something else" });
    expect(form.fields.name).toBe("More partners");
    await save();
    expect(answer).toEqual({ kind: "saved", id: "made" });
    expect(sent()[1]).toEqual(sent()[0]);
  });

  it("puts the refusal of an old server at the short name", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(400, "invalid", "Unknown or immutable field: measureName"));
    await show();
    await set({ ...NEW, measureName: "Partners now" });
    await save();
    expect(sent()[0].body.measureName).toBe("Partners now");
    expect(answer).toMatchObject({ kind: "refused", place: "measureName" });
    expect(form.locked).toBe(false);
    expect(form.fields.name.trim()).toBe("More partners");
  });
});

describe("a change", () => {
  it("needs a reason, and sends no result and no unchanged list of tasks", async () => {
    await show(goal);
    expect(places()).toEqual(["reason"]);
    await set({ name: "Reduce rework in both halls", reason: "Clear words" });
    await save();
    expect(sent()).toEqual([
      {
        path: "/companies/co/goals/quality",
        method: "PATCH",
        body: {
          version: 7, name: "Reduce rework in both halls", description: "Share of all parts.", ownerId: "vikram",
          departmentId: "d", unit: "%", baseline: 8, target: 3, dueDate: "2027-01-09", reason: "Clear words",
          retryKey: expect.any(String),
        },
      },
    ]);
    expect(answer).toEqual({ kind: "saved", id: "quality" });
  });

  it("asks for a new result only with a new unit", async () => {
    await show(goal);
    expect(form.needsResult).toBe(false);
    await set({ unit: "parts", reason: "We count parts now" });
    expect(places()).toEqual(["value", "source"]);
    expect(form.problems[0].text).toBe("A new unit needs a new result. Write the value now.");
    await set({ value: "12", measurementReason: "Quality list" });
    await save();
    expect(sent()[0].body).toMatchObject({
      unit: "parts", current: 12, effectiveAt: "2026-12-24T12:00:00.000Z", measurementReason: "Quality list", evidence: [],
    });
  });

  it("takes a short name out again only on a server that has one", async () => {
    await show({ ...goal, measureName: "Rework now" });
    await set({ measureName: "", reason: "Not needed" });
    await save();
    expect(sent()[0].body.measureName).toBe("");
  });

  it("keeps the typed words in a conflict, and takes the newest value of what was not touched", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(409, "version_conflict", "Changed"));
    await show(goal);
    await set({ name: "My new name", reason: "Clear words" });
    await save();
    expect(answer).toEqual({ kind: "conflict" });
    await show({ ...goal, version: 8, name: "Name of the other person", target: 2 });
    expect(form.changed).toBe(true);
    await run(() => form.loadAgain());
    expect(form.changed).toBe(false);
    expect(form.fields).toMatchObject({ name: "My new name", target: "2", reason: "Clear words" });
    await save();
    expect(sent()[1].body).toMatchObject({ version: 8, name: "My new name", target: 2 });
    expect(sent()[1].body.retryKey).not.toBe(sent()[0].body.retryKey);
  });

  it("explains a lost right without a wrong promise", async () => {
    env.request.mockRejectedValueOnce(new NativeApiError(404, "not_found", "No"));
    await show(goal);
    await set({ reason: "Clear words" });
    await save();
    expect(answer).toMatchObject({ kind: "refused", text: expect.stringContaining("Nothing was saved.") });
  });
});
