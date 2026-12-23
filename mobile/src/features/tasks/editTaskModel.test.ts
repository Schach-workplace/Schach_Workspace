// U-TASK-09: only changed fields are sent, and a new deadline needs its reason.
import { describe, expect, it } from "vitest";
import type { WorkTask } from "../shell/workspaceTypes";
import { editChange, editLocks, editProblems, editStart, type EditTaskValues } from "./editTaskModel";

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
    expect(change({ dependencies: ["seen", "b"] })).toEqual({ dependencies: ["seen", "b"] });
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

it("says who can change a locked field", () => {
  expect(editLocks(as("boss"), task)).toEqual({});
  expect(editLocks(as("owner"), task).title).toContain("gave you this task");
  expect(editLocks(as("owner"), task).projectId).toContain("manager");
  expect(editLocks(as("maker"), task).title).toBeUndefined();
});
