// U-TASK-09: only changed fields are sent, and a new deadline needs its reason.
import { describe, expect, it } from "vitest";
import type { WorkTask } from "../shell/workspaceTypes";
import {
  editChange,
  editedFields,
  editLanded,
  editLocks,
  editProblems,
  editStart,
  rebaseEdit,
  type EditTaskValues,
} from "./editTaskModel";

const zone = "Asia/Kolkata";
const today = "2026-12-24";
const task: WorkTask = {
  id: "t", title: "Check the panels", description: "All of them", status: "todo", version: 4,
  ownerId: "owner", reviewerId: "rev", requiresApproval: false, createdBy: "maker", departmentId: "d1",
  deadlineMode: "all_day", dueDate: "2026-12-20", dueAt: "", dueTimezone: "",
  originalDueAt: "", originalDueDate: "2026-12-20", attachments: [], dependencies: ["seen"], estimatedHours: 6,
};
const person = (id: string, role = "member") => ({ id, role, departmentId: "d1", managerId: "", active: true });
const people = [person("owner"), person("maker"), person("boss", "founder")];
const as = (id: string) => ({ me: people.find((one) => one.id === id)!, people });
const edited = (more: Partial<EditTaskValues>, of = task) => ({ ...editStart(of, zone), ...more });
const change = (more: Partial<EditTaskValues>, who = "boss", of = task) =>
  editChange(edited(more, of), of, editLocks(as(who), of), { zone });
const problems = (more: Partial<EditTaskValues>, of = task) =>
  editProblems(edited(more, of), of, { zone, today }).map(({ field }) => field);

describe("what is sent", () => {
  it("is nothing without a change, so hidden dependencies stay", () => {
    expect(change({})).toEqual({});
  });
  it("is only the changed field", () => {
    expect(change({ title: "  New title " })).toEqual({ title: "New title" });
    expect(change({ effort: "2,5" })).toEqual({ estimatedHours: 2.5 });
    expect(change({ effort: "" })).toEqual({ estimatedHours: 0, estimateProvided: false });
    expect(change({ effort: "0" })).toEqual({ estimatedHours: 0 });
    expect(change({ collaborators: ["helper"], allocations: { helper: "2,5" } })).toEqual({
      collaborators: ["helper"], collaboratorHours: { helper: 2.5 },
    });
    expect(change({ dependencies: ["seen", "b"] })).toEqual({ dependencies: ["seen", "b"] });
  });
  it("holds people, links and the progress as the server knows them", () => {
    expect(change({ progress: "45" })).toEqual({ progress: 45 });
    expect(change({ ownerId: "maker", projectId: "p", recurrence: "weekly", tags: ["Site"] })).toEqual({
      ownerId: "maker", projectId: "p", recurrence: "weekly", tags: ["Site"],
    });
  });
  it("has the reason with a new deadline, and only then", () => {
    expect(change({ deadlineReason: "Not used" })).toEqual({});
    expect(change({ dueDate: "2026-12-28", deadlineReason: " The glass is late " })).toMatchObject({
      dueDate: "2026-12-28", deadlineMode: "all_day", deadlineChangeReason: "The glass is late",
    });
    expect(change({ dueDate: "", deadlineReason: "No date yet" })).toMatchObject({
      dueDate: "", deadlineChangeReason: "No date yet",
    });
  });
  it("never has a locked field", () => {
    const wish = { title: "Mine now", ownerId: "maker", reviewerId: "owner", priority: "high" };
    expect(change(wish, "owner")).toEqual({ priority: "high" });
    const strict = { ...task, requiresApproval: true };
    expect(change({ requiresApproval: false }, "boss", strict)).toEqual({});
    const listed = { ...task, checklist: [{ id: "1", text: "One", done: false }] };
    expect(change({ progress: "50" }, "boss", listed)).toEqual({});
  });
});

describe("what is wrong", () => {
  it("is nothing on an untouched task with an old deadline", () => {
    expect(problems({})).toEqual([]);
  });
  it("is told for the field", () => {
    expect(problems({ title: " " })).toEqual(["title"]);
    expect(problems({ dueDate: "2026-12-28" })).toEqual(["deadlineReason"]);
    expect(problems({ dueDate: "2026-12-22", deadlineReason: "x" })).toEqual(["dueDate"]);
    expect(problems({ startDate: "2026-12-21" })).toEqual(["startDate"]);
    expect(problems({ progress: "101" })).toEqual(["progress"]);
    expect(problems({ requiresApproval: true, reviewerId: "" })).toEqual(["reviewerId"]);
    expect(problems({ requiresApproval: true, reviewerId: "owner" })).toEqual(["reviewerId"]);
    expect(problems({ dueDate: "", deadlineReason: "x", recurrence: "weekly" })).toEqual(["recurrence"]);
    expect(problems({ dueTime: "16:30", deadlineReason: "x", dueDate: "2026-12-28", recurrence: "weekly" })).toEqual([
      "recurrence",
    ]);
  });
});

describe("the limits of the server", () => {
  const checks = (count: number, text = "c") => Array.from({ length: count }, (_, i) => ({ id: `${i}`, text, done: false }));
  const many = (count: number) => Array.from({ length: count }, (_, i) => `t${i}`);
  // "क" is one character and three bytes
  it("lets a value go that is just small enough", () => {
    expect(
      problems({
        title: "क".repeat(240), description: "क".repeat(6666) + "ab", effort: "100000",
        tags: [...many(29), "क".repeat(20)], checklist: checks(100, "क".repeat(166) + "xy"),
        dueDate: "2026-12-28", deadlineReason: "a".repeat(4000),
      }),
    ).toEqual([]);
  });
  it.each<[string, Partial<EditTaskValues>]>([
    ["title", { title: "a".repeat(241) }],
    ["description", { description: "a".repeat(20_001) }],
    ["tags", { tags: many(31) }],
    ["tags", { tags: ["क".repeat(21)] }],
    ["checklist", { checklist: checks(101) }],
    ["checklist", { checklist: checks(1, "क".repeat(167)) }],
    ["checklist", { checklist: checks(1, "  ") }],
    ["effort", { effort: "100001" }],
    ["effort", { effort: "-1" }],
    ["effort", { effort: "abc" }],
    ["deadlineReason", { dueDate: "2026-12-28", deadlineReason: "क".repeat(1334) }],
  ])("stops one that is too much: %s", (field, more) => {
    expect(problems(more)).toEqual([field]);
  });
});

describe("somebody else saved first", () => {
  const rebase = (more: Partial<EditTaskValues>, now: Partial<WorkTask>, who = "boss", of = task) => {
    const fresh = { ...of, version: 5, ...now };
    return rebaseEdit(edited(more, of), { before: of, now: fresh, locks: editLocks(as(who), fresh), zone });
  };
  it("keeps what was typed and takes the rest", () => {
    const { values, theirs } = rebase({ title: "Mine" }, { title: "Theirs", priority: "high" });
    expect([values.title, values.priority]).toEqual(["Mine", "high"]);
    expect(theirs).toEqual(["title", "priority"]);
  });
  it("marks nothing for a comment, or when both wrote the same", () => {
    expect(rebase({ title: "Mine" }, {}).theirs).toEqual([]);
    expect(rebase({ title: "Same" }, { title: "Same" }).theirs).toEqual([]);
  });
  it("keeps day and time together, with the reason", () => {
    const { values, theirs } = rebase({ dueDate: "2026-12-28", deadlineReason: "Late" }, { dueDate: "2026-12-30" });
    expect([values.dueDate, values.dueTime, values.deadlineReason]).toEqual(["2026-12-28", "", "Late"]);
    expect(theirs).toEqual(["dueDate"]);
  });
  it("puts two checklists together and never takes a tick away", () => {
    const item = (id: string, text: string, done = false) => ({ id, text, done });
    const listed = { ...task, checklist: [item("1", "One"), item("2", "Two"), item("3", "Three")] };
    const { values } = rebase(
      { checklist: [item("1", "One more"), item("2", "Two"), item("9", "Mine")] },
      { checklist: [item("1", "One", true), item("3", "Three"), item("4", "Theirs")] },
      "boss",
      listed,
    );
    expect(values.checklist).toEqual([item("1", "One more", true), item("9", "Mine"), item("4", "Theirs")]);
  });
  it("does not keep a value in a field that is locked now", () => {
    expect(rebase({ requiresApproval: false, title: "Mine" }, { requiresApproval: true }).values.requiresApproval).toBe(true);
  });
});

it("knows its own change after a lost answer", () => {
  expect(editLanded({ title: "New", tags: ["a"] }, { ...task, title: "New", tags: ["a"] })).toBe(true);
  expect(editLanded({ dueAt: "2026-12-28T10:30:00.000Z" }, { ...task, dueAt: "2026-12-28T10:30:00Z" })).toBe(true);
  expect(editLanded({ title: "New" }, task)).toBe(false);
});

it("counts the day and the time as one change", () => {
  expect(editedFields(edited({ dueDate: "2026-12-28", dueTime: "16:00", title: "New", deadlineReason: "x" }), task, zone)).toEqual([
    "title",
    "dueDate",
  ]);
});

it("says who can change a locked field", () => {
  expect(editLocks(as("boss"), task)).toEqual({});
  expect(editLocks(as("owner"), task).title).toContain("gave you this task");
  expect(editLocks(as("owner"), task).projectId).toContain("manager");
  expect(editLocks(as("maker"), task).title).toBeUndefined();
});
