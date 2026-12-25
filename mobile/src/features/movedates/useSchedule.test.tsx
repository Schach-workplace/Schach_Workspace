// @vitest-environment happy-dom
// U-PROJ-07: 367 days are refused, one wish for all days goes out as such, a refused task is named, a preview that is
// too old says so, and after a lost answer the same confirmation goes out again.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllBusinessAttempts } from "../../../../shared/business/attempts";
import { NativeApiError } from "../../client";
import { clearAllDrafts } from "../../conversationDrafts";
import { shiftOf } from "./moveRules";
import { useSchedule, type MoveAnswer, type MoveSource, type Schedule } from "./useSchedule";

const env = vi.hoisted(() => ({ w: {} as any, request: vi.fn(), keys: 0 }));
vi.mock("expo-crypto", () => ({ randomUUID: () => `key-${++env.keys}` }));
vi.mock("expo-router", () => ({ usePreventRemove: () => () => {} }));
vi.mock("../../client", () => ({
  client: { endpoint: "https://fixture.test", generation: 1, request: env.request },
  NativeApiError: class extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message);
    }
  },
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

const task = (id: string, more = {}) => ({
  id, title: id.toUpperCase(), projectId: "p1", status: "todo", version: 3, ownerId: "me", createdBy: "me",
  startDate: "2026-12-28", dueDate: "2026-12-31", deadlineMode: "all_day", dueAt: "", dueTimezone: "", ...more,
});

let tasks: Record<string, any>;
let proposal: Record<string, any>;
let answers: { preview: () => unknown; apply: () => unknown };
let shown: Schedule;
let root: Root;
const capture = (value: Schedule) => {
  shown = value;
};
function Probe({ source, onValue }: { source: MoveSource; onValue: (value: Schedule) => void }) {
  const value = useSchedule(source, env.w.work, env.w.work.tasks);
  useEffect(() => onValue(value));
  return null;
}
const show = (source: MoveSource = { kind: "project", projectId: "p1" }) =>
  act(async () => root.render(<Probe source={source} onValue={capture} />));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T05:00:00Z") });
  tasks = { a: task("a"), b: task("b") };
  env.w = {
    company: "c", foreground: true, policyEpoch: 1, recordEpoch: 0, session: { user: { id: "me" } },
    refresh: vi.fn(async () => {}),
    work: {
      readBasis: "b", me: { id: "me", role: "member" }, company: { id: "c", timezone: "Asia/Kolkata" }, people: [],
      departments: [], tasks: [tasks.a, tasks.b],
    },
  };
  proposal = {
    id: "s1", version: 1, method: "calendar_day_shift", expiresAt: "2026-12-24T05:30:00Z", expired: false,
    rows: [{ taskId: "a", title: "A", version: 3 }], advisories: [], notice: "", context: {},
  };
  answers = { preview: () => ({ proposal }), apply: () => ({ ids: ["a"] }) };
  env.request.mockReset().mockImplementation(async (path: string, method?: string) => {
    if (method) return path.endsWith("/apply") ? answers.apply() : answers.preview();
    if (path.includes("/task-schedule/")) return { proposal };
    if (path.endsWith("/projects/p1")) return { project: { id: "p1", version: 8 } };
    const id = path.split("/").at(-1)!;
    if (!tasks[id]) throw new NativeApiError(404, "not_found", "Not found");
    return { task: tasks[id] };
  });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearAllBusinessAttempts();
  clearAllDrafts();
  vi.useRealTimers();
});

const posts = (end: string) =>
  env.request.mock.calls.filter(([path, method]) => method === "POST" && path.endsWith(end)).map(([, , body]) => body);
async function choose(...ids: string[]) {
  await act(async () => ids.forEach((id) => shown.toggle(id, true)));
  await act(async () => shown.reasonForAll("The hall is late"));
}
async function preview() {
  let answer!: MoveAnswer;
  await act(async () => void (answer = await shown.preview()));
  return answer;
}

it("refuses 0, 367 and words as days", () => {
  expect(["1", "366"].map((days) => shiftOf({ days, later: false }))).toEqual([-1, -366]);
  for (const days of ["", "0", "367", "1.5", "two"]) expect(shiftOf({ days, later: true })).toBeNull();
});

describe("the preview", () => {
  it("moves nothing without a task, a reason or good days", async () => {
    await show();
    expect(shown.problem).toBe("No task is chosen");
    await act(async () => shown.toggle("a", true));
    expect(shown.problem).toBe("A reason is missing");
    await act(async () => shown.reasonForAll("The hall is late"));
    await act(async () => shown.change({ days: "367" }));
    expect(shown.problem).toBe("Days must be from 1 to 366");
    await preview();
    expect(posts("/preview")).toEqual([]);
  });

  it("sends the same days for all, with the versions of the tasks and the project", async () => {
    await show();
    await choose("a", "b");
    await act(async () => shown.change({ days: "3" }));
    expect(await preview()).toEqual({ kind: "ok" });
    const change = {
      version: 3, startDate: "2026-12-31", dueDate: "2027-01-03", deadlineMode: "all_day", dueAt: "", dueTimezone: "",
      reason: "The hall is late",
    };
    expect(posts("/preview")).toEqual([
      {
        method: "calendar_day_shift", dayOffset: 3, changes: [{ taskId: "a", ...change }, { taskId: "b", ...change }],
        context: { projects: [{ id: "p1", version: 8 }], milestones: [] }, retryKey: expect.any(String),
      },
    ]);
    expect(shown.showing).toBe(true);
    expect(posts("/apply")).toEqual([]);
  });

  it("sends every date by itself when one task has a time", async () => {
    env.w.work.tasks[1] = task("b", {
      deadlineMode: "timed", dueAt: "2026-12-31T10:30:00.000Z", dueTimezone: "Asia/Kolkata",
    });
    await show();
    await choose("a", "b");
    await preview();
    const [sent] = posts("/preview");
    expect(sent.method).toBe("manual");
    expect(sent).not.toHaveProperty("dayOffset");
    expect(sent.changes[0]).toMatchObject({ taskId: "a", dueDate: "2027-01-01" });
    expect(sent.changes[1]).toMatchObject({ taskId: "b", dueDate: "2026-12-31", dueAt: "2026-12-31T10:30:00.000Z" });
  });

  it("sends a date and a time that were chosen by hand together, in the time zone of the company", async () => {
    await show();
    await choose("a");
    await act(async () => shown.change({ way: "dates" }));
    const deadline = { ...shown.rows[0].deadline, dueDate: "2027-01-22", timed: true };
    await act(async () => shown.edit("a", { deadline }));
    expect(shown.problem).toBe("A date is missing");
    await preview();
    expect(posts("/preview")).toEqual([]);
    await act(async () => shown.edit("a", { deadline: { ...deadline, time: "16:30" } }));
    await preview();
    expect(posts("/preview")[0].changes).toEqual([
      expect.objectContaining({
        taskId: "a", dueDate: "2027-01-22", deadlineMode: "timed", dueAt: "2027-01-22T11:00:00.000Z",
        dueTimezone: "Asia/Kolkata", reason: "The hall is late",
      }),
    ]);
  });

  it("never sends a finished task, also when it was chosen before", async () => {
    await show();
    await choose("a", "b");
    env.w = { ...env.w, work: { ...env.w.work, tasks: [tasks.a, task("b", { status: "done" })] } };
    await show();
    expect(shown.fixed.map(({ why }) => why)).toEqual(["Done"]);
    await preview();
    expect(posts("/preview")[0].changes.map(({ taskId }: { taskId: string }) => taskId)).toEqual(["a"]);
  });

  it("drops the preview and the typed reasons when the server refuses it", async () => {
    await show();
    await choose("a");
    await preview();
    expect(shown.proposal?.id).toBe("s1");
    const answered = env.request.getMockImplementation()!;
    env.request.mockImplementation(async (path: string, method?: string) => {
      if (path.includes("/task-schedule/")) throw new NativeApiError(404, "not_found", "Not found");
      return answered(path, method);
    });
    env.w = { ...env.w, executionEpoch: 1 };
    await show();
    expect(shown.proposal).toBeUndefined();
    expect(shown.proposalDenied).toBe(true);
    expect(shown.draft.edits).toEqual({});
    await act(async () => shown.discard());
    expect(shown.showing).toBe(false);
    expect(shown.draft.edits).toEqual({});
    expect(shown.rows).toEqual([]);
  });

  it("names the tasks that the server does not move", async () => {
    await show();
    await choose("a", "b");
    answers.preview = () => {
      throw new NativeApiError(409, "version_conflict", "This record changed.");
    };
    tasks.a = task("a", { version: 4 });
    delete tasks.b;
    expect(await preview()).toEqual({
      kind: "refused",
      text: "Nothing was moved. These tasks cannot be moved now:",
      tasks: [
        { id: "a", title: "A", why: "Somebody changed it" },
        { id: "b", title: "B", why: "You cannot open it any more" },
      ],
    });
    expect(shown.showing).toBe(false);
    expect(shown.rows[0].reason).toBe("The hall is late");
  });

  it("compares with the plan when the tasks come from Check the plan", async () => {
    const context = { sources: [{ id: "a", version: 3 }], projects: [], milestones: [] };
    env.request.mockImplementation(async (path: string, method?: string) => {
      if (method) return { proposal };
      if (path.includes("/planning/summary?")) return { projectionBasis: "basis" };
      if (path.includes("/planning/schedule-seed?")) return { tasks: [], context };
      return { proposal };
    });
    await show({ kind: "plan", ids: ["a"], filters: { from: "2026-12-21", to: "2027-01-31" } });
    await choose("a");
    await preview();
    const seed = env.request.mock.calls.find(([path]) => path.includes("schedule-seed"))![0];
    expect(seed).toContain("projectionBasis=basis");
    expect(seed).toContain("taskIds=a");
    expect(posts("/preview")[0].context).toEqual(context);
  });
});

describe("the confirmation", () => {
  it("sends the same confirmation again after a lost answer", async () => {
    await show();
    await choose("a");
    await preview();
    answers.apply = () => {
      throw new NativeApiError(0, "network", "No answer");
    };
    const moved = vi.fn();
    await act(async () => expect(await shown.apply(moved)).toEqual({ kind: "lost" }));
    expect(shown.unknown).toBe(true);
    answers.apply = () => ({ ids: ["a"] });
    await act(async () => expect(await shown.apply(moved)).toEqual({ kind: "ok" }));
    expect(posts("/apply")).toHaveLength(2);
    expect(posts("/apply")[1]).toEqual(posts("/apply")[0]);
    expect(posts("/apply")[0]).toMatchObject({ proposalId: "s1", expectedProposalVersion: 1 });
    expect(moved).toHaveBeenCalledOnce();
    expect(shown.typed).toBe(false);
  });

  it("still offers the same confirmation after the page was closed and opened again", async () => {
    await show();
    await choose("a");
    await preview();
    answers.apply = () => {
      throw new NativeApiError(0, "network", "No answer");
    };
    await act(async () => void (await shown.apply(vi.fn())));
    await act(async () => root.unmount());
    root = createRoot(document.createElement("div"));
    await show();
    expect(shown.unknown).toBe(true);
    answers.apply = () => ({ ids: ["a"] });
    await act(async () => expect(await shown.apply(vi.fn())).toEqual({ kind: "ok" }));
    expect(posts("/apply")).toHaveLength(2);
    expect(posts("/apply")[1]).toEqual(posts("/apply")[0]);
  });

  it("knows when the preview is too old", async () => {
    await show();
    await choose("a");
    await preview();
    expect(shown.expired).toBe(false);
    await act(async () => void (await vi.advanceTimersByTimeAsync(31 * 60_000)));
    expect(shown.expired).toBe(true);
  });

  it("names the task that changed after the preview, and the next try is a new preview", async () => {
    await show();
    await choose("a");
    await preview();
    answers.apply = () => {
      throw new NativeApiError(409, "version_conflict", "Changed");
    };
    proposal = { ...proposal, rows: [{ taskId: "a", title: "A", version: 4 }] };
    await act(async () => expect(await shown.apply(vi.fn())).toMatchObject({ kind: "refused" }));
    expect(shown.outdated.map(({ title }) => title)).toEqual(["A"]);
    expect(shown.unknown).toBe(false);
    await act(async () => shown.backToChoose());
    expect(shown.showing).toBe(false);
    expect(shown.rows.map(({ reason }) => reason)).toEqual(["The hall is late"]);
  });
});
