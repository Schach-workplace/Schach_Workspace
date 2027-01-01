// U-TASK-04: how many of the folded fields are filled, and the line of each closed group.
import { expect, it, vi } from "vitest";
import { emptyTaskDraft, type TaskCreateDraft } from "../../taskCreateModel";
import type { WorkData } from "../shell/workspaceTypes";
import { TASK_GROUPS, detailWords, filledLine, groupLine, groupOf, projectSentence, usedTags } from "./taskFormGroups";

vi.mock("../../ui/icons", () => ({ icons: {} }));

const me = { id: "me", name: "Rohan Mehta", role: "founder", departmentId: "", managerId: "", active: true };
const task = (id: string, tags: string[] = []) => ({ id, title: `Task ${id}`, tags });
const work = {
  me,
  company: { timezone: "Asia/Kolkata" },
  people: [me, { ...me, id: "aditi", name: "Aditi Rao" }],
  departments: [{ id: "site", name: "Site operations" }],
  projects: [{ id: "p", name: "Phoenix Tower" }],
  tasks: [task("1", ["Quality", "Formwork"]), task("2", ["Formwork"]), task("3", ["Quality", "Formwork"]), task("4")],
} as unknown as WorkData;

const lines = (draft: TaskCreateDraft) => {
  const words = detailWords(draft, work);
  return [filledLine(words), ...TASK_GROUPS.map((group) => groupLine(group, words))];
};

it("counts nothing in an empty form, and says what each group is for", () => {
  expect(lines(emptyTaskDraft(work))).toEqual([
    "0 of 8 filled",
    "Reviewer, effort, approval",
    "Depends on, parent task",
    "Who helps, repeat, tags",
  ]);
});

it("counts every filled field and shows its value", () => {
  const full: TaskCreateDraft = {
    ...emptyTaskDraft(work),
    description: "The podium is measured.",
    checklist: ["a", "b", "c"].map((id) => ({ id, text: id, done: false })),
    tags: "Formwork, Quality",
    departmentId: "site",
    projectId: "p",
    parentId: "1",
    dependencies: ["2", "3"],
    startDate: "2026-12-28",
    estimatedHours: "2,5",
    reviewerId: "aditi",
    requiresApproval: true,
    collaborators: ["me", "aditi"],
  };
  expect(lines(full)).toEqual([
    "7 of 8 filled",
    "Aditi Rao, 2.5 hours, approval needed",
    "Task 2, Task 3, Task 1",
    "2 people, Formwork, Quality",
  ]);
  expect(lines({ ...full, recurrence: "weekly", estimatedHours: "1" }).slice(0, 4)).toEqual([
    "8 of 8 filled",
    "Aditi Rao, 1 hour, approval needed",
    "Task 2, Task 3, Task 1",
    "2 people, Weekly, Formwork, Quality",
  ]);
  const words = detailWords(full, work);
  expect([words.outcome, words.checklist, words.department, words.project, words.status, words.startDate]).toEqual([
    "The podium is measured.", "3 checks", "Site operations", "Phoenix Tower", "To do", "Mon 28 Dec 2026",
  ]);
});

it("distinguishes zero from blank, and shows a wrong number", () => {
  const words = (estimatedHours: string) => detailWords({ ...emptyTaskDraft(work), estimatedHours }, work).effort;
  expect([words(""), words("0"), words("x2")]).toEqual(["", "0 hours", "x2"]);
});

it("knows the group of an error", () => {
  expect([groupOf("title"), groupOf("checklist"), groupOf("dependencies"), groupOf("effort"), groupOf("reviewer")])
    .toEqual([undefined, undefined, "related", "review", "review"]);
});

it("says what a project changed, without the choices of the person", () => {
  const before = { ownerId: "me", departmentId: "", reviewerId: "", requiresApproval: false };
  const draft: TaskCreateDraft = {
    ...emptyTaskDraft(work), projectId: "p", beforeProject: before,
    ownerId: "aditi", reviewerId: "me", requiresApproval: true,
  };
  expect(projectSentence(draft)).toBe("The project also changed the owner, the reviewer and the approval.");
  expect(projectSentence({ ...draft, manual: { reviewerId: "me", requiresApproval: true } }))
    .toBe("The project also changed the owner.");
  expect(projectSentence({ ...draft, ...before })).toBe("");
  expect(projectSentence({ ...draft, projectId: "" })).toBe("");
});

it("offers the tags of real tasks, most used first", () => {
  expect(usedTags(work)).toEqual(["Formwork", "Quality"]);
  expect(usedTags({ ...work, tasks: [] })).toEqual([]);
});
