import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  canAddChecklistItem,
  pendingChecklistError,
  taskEffort,
  taskFieldsError,
  taskTitleError,
} from "../../shared/taskValidation";
import type { TaskTemplateView, TemplatePreview } from "../../shared/business/types";
import {
  emptyTaskDraft,
  newTaskDraft,
  problemNote,
  projectAssignment,
  taskCreateDeadline,
  taskCreatePayload,
  taskCreateProblems,
  templateDraft,
  type TaskCreateDraft,
} from "./taskCreateModel";
import type { WorkData } from "./features/shell/workspaceTypes";
import type { ProjectDetail } from "./execution";

const today = "2026-12-24";
// A new task starts today, so the clock must stand on that day
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T06:00:00Z") }));
afterEach(() => void vi.useRealTimers());
const team = (role = "founder") => {
  const me = { id: "me", name: "Rohan", role, departmentId: "d1", managerId: "boss", active: true };
  return {
    company: { timezone: "Asia/Kolkata" },
    me,
    people: [
      me,
      { id: "boss", name: "Aditi", role: "head", departmentId: "d1", managerId: "", active: true },
      { id: "dev", name: "Dev", role: "member", departmentId: "d2", managerId: "boss", active: true },
    ],
    departments: [{ id: "d1", name: "Design" }, { id: "d2", name: "Site" }],
    tasks: [],
  } as unknown as WorkData;
};
const ready = (more: Partial<TaskCreateDraft> = {}): TaskCreateDraft => ({
  ...emptyTaskDraft(team()),
  title: "Check formwork",
  dueDate: "2026-12-31",
  ...more,
});
const problemsOf = (draft: TaskCreateDraft, zone = "Asia/Kolkata") =>
  taskCreateProblems(draft, taskCreateDeadline(draft, zone), today);
const fieldsOf = (draft: TaskCreateDraft) => problemsOf(draft).map(({ field }) => field);

it("counts titles in code points, checklists and descriptions in UTF-8 bytes", () => {
  for (const count of [80, 81, 240]) {
    expect(taskTitleError("क".repeat(count))).toBe("");
    expect(taskTitleError("😀".repeat(count))).toBe("");
  }
  expect(taskTitleError("क".repeat(241))).toContain("240");
  expect(taskFieldsError({ description: "a".repeat(6001) })).toBe("");
  expect(taskFieldsError({ description: "क".repeat(6666) + "ab" })).toBe("");
  expect(taskFieldsError({ description: "क".repeat(6667) })).toContain("20,000");
  expect(canAddChecklistItem("क".repeat(166) + "xy", 99)).toBe(true);
  expect(canAddChecklistItem("क".repeat(167), 99)).toBe(false);
  expect(canAddChecklistItem("pending", 100)).toBe(false);
  expect(pendingChecklistError("pending", 100)).toContain("100 items");
  expect(pendingChecklistError("   ", 100)).toBe("");
});

it("sends manual overrides and leaves project metadata out of the request", () => {
  const me = { id: "me", role: "member", departmentId: "mine", active: true };
  const work = {
    company: { timezone: "UTC" }, me,
    people: [me, { id: "outside", role: "member", departmentId: "other", active: true }],
  } as WorkData;
  const project = {
    id: "p", taskOwnerPolicy: "fixed", defaultTaskOwnerId: "outside", defaultRequiresApproval: true,
  } as ProjectDetail["project"];
  const start = newTaskDraft(work);
  const selected = { ...start, ...projectAssignment(start, work, project) };
  expect(selected).toMatchObject({ ownerId: "me", departmentId: "mine", requiresApproval: false });
  const manual = { reviewerId: "outside", requiresApproval: true };
  const edited = { ...selected, ...manual, manual, estimatedHours: "2,5", tags: "qa, qa" };
  const cleared = { ...edited, ...projectAssignment(edited, work) };
  const payload = taskCreatePayload(cleared, null);
  expect(payload).toMatchObject({ ...manual, projectId: "", estimatedHours: 2.5, tags: ["qa"] });
  expect(payload).not.toHaveProperty("manual");
  expect(payload).not.toHaveProperty("beforeProject");
  expect(taskEffort("")).toBe(0);
  expect(taskEffort("0")).toBe(0);
  expect(taskEffort("1,2,3")).toBeNaN();
});

// U-TASK-01: the new form sends all 21 fields of createTaskFields in backend/platform/tasks.go, and nothing else
it("sends every field that the server knows", () => {
  const draft = ready({ template: { id: "t", name: "Pour" }, undecided: [], criterion: "" });
  const payload = taskCreatePayload(draft, taskCreateDeadline(draft, "Asia/Kolkata").value);
  expect(Object.keys(payload).sort()).toEqual([
    "checklist", "collaboratorHours", "collaborators", "deadlineMode", "departmentId", "dependencies", "description", "dueAt", "dueDate",
    "dueTimezone", "estimateProvided", "estimatedHours", "ownerId", "parentId", "priority", "projectId", "recurrence", "requiresApproval",
    "reviewerId", "startDate", "status", "tags", "title",
  ]);
});

it("splits total hours only among current collaborators and distinguishes an unknown estimate from zero", () => {
  const draft = ready({
    ownerId: "me",
    collaborators: ["me", "sam", "lee"],
    estimatedHours: "6",
    allocations: { me: "6", sam: "2,5", removed: "8" },
  });
  expect(taskCreatePayload(draft, null)).toMatchObject({
    estimatedHours: 6, estimateProvided: true, collaboratorHours: { sam: 2.5 },
  });
  expect(fieldsOf({ ...draft, estimatedHours: "2" })).toContain("effort");
  expect(fieldsOf({ ...draft, allocations: { lee: "-1" } })).toContain("effort");
  expect(taskCreatePayload(ready({ estimatedHours: "" }), null).estimateProvided).toBe(false);
  expect(taskCreatePayload(ready({ estimatedHours: "0" }), null).estimateProvided).toBe(true);
});

it("starts today as on the website, without a deadline, a time and an effort", () => {
  expect(emptyTaskDraft(team())).toMatchObject({
    startDate: today, dueDate: "", wallTime: "", estimatedHours: "", status: "todo", priority: "medium",
    ownerId: "me", departmentId: "d1", reviewerId: "boss", requiresApproval: false,
  });
});

it("needs only a title, an owner and a deadline, and names the first missing thing", () => {
  const empty = problemsOf({ ...emptyTaskDraft(team()), ownerId: "" });
  expect(empty.map(({ error }) => error)).toEqual(["Give the task a title.", "Choose an owner.", "Choose a deadline."]);
  expect(problemNote(empty)).toBe("Title is missing");
  expect(problemNote(problemsOf(ready({ dueDate: "" })))).toBe("Deadline is missing");
  expect(problemsOf(ready())).toEqual([]);
  expect(problemNote([])).toBe("Ready");
});

it("takes no day that is over, and today", () => {
  expect(fieldsOf(ready({ dueDate: "2026-12-23" }))).toEqual(["deadline"]);
  expect(fieldsOf(ready({ dueDate: today }))).toEqual([]);
});

it("says what is wrong with a time", () => {
  const [missing] = problemsOf(ready({ deadlineMode: "timed" }));
  expect(missing).toMatchObject({ field: "time", error: "Choose the time, or set the deadline to all day." });
  // New York, 2027: 2:30 does not exist on 14 March, and 1:30 is there twice on 7 November
  const spring = ready({ deadlineMode: "timed", dueDate: "2027-03-14", wallTime: "02:30", timezone: "America/New_York" });
  expect(problemsOf(spring).map(({ field, missing: note }) => [field, note])).toEqual([["time", undefined]]);
  const autumn = { ...spring, dueDate: "2027-11-07", wallTime: "01:30" };
  expect(fieldsOf(autumn)).toEqual(["instant"]);
  const [, second] = taskCreateDeadline(autumn, "Asia/Kolkata").choices;
  expect(fieldsOf({ ...autumn, instant: second })).toEqual([]);
});

it("keeps the limits of the server", () => {
  const checks = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `${i}`, text: `c${i}`, done: false }));
  const many = (count: number) => Array.from({ length: count }, (_, i) => `id${i}`);
  const cases: [Partial<TaskCreateDraft>, string[]][] = [
    [{ title: "क".repeat(240) }, []],
    [{ title: "a".repeat(241) }, ["title"]],
    [{ description: "a".repeat(20000) }, []],
    [{ description: "a".repeat(20001) }, ["outcome"]],
    [{ checklist: checks(100) }, []],
    [{ checklist: checks(101) }, ["checklist"]],
    [{ criterion: "not added yet" }, ["checklist"]],
    [{ tags: many(30).join(",") }, []],
    [{ tags: many(31).join(",") }, ["tags"]],
    [{ tags: "a".repeat(61) }, ["tags"]],
    [{ dependencies: many(101) }, ["dependencies"]],
    [{ collaborators: many(101) }, ["collaborators"]],
    [{ estimatedHours: "2,5" }, []],
    [{ estimatedHours: "100001" }, ["effort"]],
    [{ estimatedHours: "two" }, ["effort"]],
    [{ startDate: "2027-01-01" }, ["startDate"]],
    [{ deadlineMode: "timed", wallTime: "16:00", recurrence: "weekly" }, ["recurrence"]],
    [{ requiresApproval: true, reviewerId: "" }, ["reviewer"]],
    [{ requiresApproval: false, reviewerId: "me" }, ["reviewer"]],
  ];
  for (const [more, fields] of cases) expect([Object.keys(more), fieldsOf(ready(more))]).toEqual([Object.keys(more), fields]);
});

const template = (defaults: Partial<TaskTemplateView["defaults"]> = {}) =>
  ({
    id: "t1", name: "Before a pour", version: 2,
    defaults: { checklist: ["Measure", "Photo"], ownerPolicy: "actor", ...defaults },
  }) as TaskTemplateView;
const preview = (fields: Record<string, unknown>, unresolved: string[] = []): TemplatePreview => ({
  fields: { title: "Check the pour", description: "Dry", priority: "high", estimatedHours: 3, tags: ["Safety", "Site"],
    status: "backlog", departmentId: "", ownerId: "me", reviewerId: "", requiresApproval: false, ...fields },
  unresolved, templateVersion: 2, projectVersion: 0,
});
let made = 0;
const fill = (old: TaskCreateDraft, ...args: Parameters<typeof preview>) =>
  templateDraft(old, team(), template(), preview(...args), () => `new${++made}`);

it("fills the form from a template and keeps the rest", () => {
  const filled = fill(ready({ collaborators: ["dev"] }), { dueDate: "2027-01-05" });
  expect(filled).toMatchObject({
    title: "Check the pour", description: "Dry", priority: "high", status: "backlog", estimatedHours: "3",
    tags: "Safety, Site", dueDate: "2027-01-05", ownerId: "me", reviewerId: "boss", collaborators: ["dev"],
    template: { id: "t1", name: "Before a pour" },
  });
  expect(filled.checklist.map(({ text, done }) => [text, done])).toEqual([["Measure", false], ["Photo", false]]);
  expect(fill(ready(), {}).dueDate).toBe("2026-12-31");
});

it("shows what the server could not decide in a template", () => {
  const filled = fill(ready(), { ownerId: "", reviewerId: "", requiresApproval: true }, ["ownerId", "reviewerId"]);
  expect(problemsOf(filled).map(({ missing }) => missing)).toEqual(["Owner is missing", "Reviewer is missing"]);
});
