// M4-T02.1: the 14 folded fields of a new task: which are filled, the words of each row, and the short line of a
// closed group.
import { taskEffort, taskTags } from "../../../../shared/taskValidation";
import { taskStatus } from "../../taskPresentation";
import type { TaskCreateDraft, TaskField } from "../../taskCreateModel";
import { dayLabel } from "../../ui/MonthGrid";
import type { WorkData } from "../shell/workspaceTypes";
import { repeat } from "./taskRepeat";

export type DetailField =
  | "outcome" | "checklist" | "tags"
  | "department" | "project" | "parent" | "dependencies"
  | "status" | "startDate" | "effort" | "recurrence"
  | "reviewer" | "approval" | "collaborators";

export type TaskGroupId = "work" | "links" | "plan" | "people";

export type TaskGroup = {
  id: TaskGroupId;
  title: string;
  hint: string; // the line of a closed group without values
  fields: readonly DetailField[];
};

export const TASK_GROUPS: readonly TaskGroup[] = [
  { id: "work", title: "The work", hint: "Outcome, checklist, tags", fields: ["outcome", "checklist", "tags"] },
  {
    id: "links",
    title: "Department, project and links",
    hint: "Department, project, parent task",
    fields: ["department", "project", "parent", "dependencies"],
  },
  {
    id: "plan",
    title: "Plan and effort",
    hint: "Status, start date, effort",
    fields: ["status", "startDate", "effort", "recurrence"],
  },
  {
    id: "people",
    title: "Review and people",
    hint: "Reviewer, approval, collaborators",
    fields: ["reviewer", "approval", "collaborators"],
  },
];

const FIELDS = TASK_GROUPS.flatMap(({ fields }) => fields);

/** The group that must open to show an error; undefined for a field that is always there. */
export const groupOf = (field: TaskField): TaskGroupId | undefined =>
  TASK_GROUPS.find(({ fields }) => (fields as readonly string[]).includes(field))?.id;

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const someOf = (names: readonly string[]) =>
  names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ");

/** What the rows show. The form Edit task has the same rows, but another draft. */
export type DetailValues = Pick<
  TaskCreateDraft,
  | "description" | "checklist" | "tags" | "departmentId" | "projectId" | "parentId" | "dependencies" | "status"
  | "startDate" | "estimatedHours" | "recurrence" | "reviewerId" | "requiresApproval" | "collaborators"
>;

/** The words of every row; "" for a field that is not filled. */
export function detailWords(draft: DetailValues, work: WorkData): Record<DetailField, string> {
  const personName = (id: string) => work.people.find((person) => person.id === id)?.name ??
    work.taskAssignments?.owners.find((person) => person.id === id)?.name ?? "";
  const taskTitle = (id: string) => work.tasks.find((task) => task.id === id)?.title ?? "A task that is not in the list";
  const hours = taskEffort(draft.estimatedHours);
  return {
    outcome: draft.description.trim(),
    checklist: draft.checklist.length ? counted(draft.checklist.length, "check", "checks") : "",
    tags: taskTags(draft.tags).join(", "),
    department: (work.taskAssignments?.departments ?? work.departments)?.find(({ id }) => id === draft.departmentId)?.name ?? "",
    project: draft.projectId
      ? (work.projects?.find(({ id }) => id === draft.projectId)?.name ?? "The chosen project")
      : "",
    parent: draft.parentId ? taskTitle(draft.parentId) : "",
    dependencies: someOf(draft.dependencies.map(taskTitle)),
    status: taskStatus(draft.status).label,
    startDate: draft.startDate ? dayLabel(draft.startDate) : "",
    // A number that cannot be right stays visible, so that it can be corrected
    effort: Number.isNaN(hours) ? draft.estimatedHours : draft.estimatedHours.trim() ? counted(hours, "hour", "hours") : "",
    recurrence: draft.recurrence === "none" ? "" : (repeat.find(({ id }) => id === draft.recurrence)?.label ?? ""),
    reviewer: draft.reviewerId ? personName(draft.reviewerId) || "Somebody who is not in the list" : "",
    approval: draft.requiresApproval ? "approval needed" : "",
    collaborators: draft.collaborators.length ? counted(draft.collaborators.length, "person", "people") : "",
  };
}

/** "1 of 14 filled" */
export const filledLine = (words: Record<DetailField, string>) =>
  `${FIELDS.filter((field) => words[field]).length} of ${FIELDS.length} filled`;

/** The line of a group: what is set inside, or what could be set there. */
export function groupLine(group: TaskGroup, words: Record<DetailField, string>): string {
  const set = group.fields.filter((field) => words[field]);
  // The outcome can be a long text: the row has it, the line only says that it is there
  return set.length ? set.map((field) => (field === "outcome" ? "Outcome" : words[field])).join(", ") : group.hint;
}

const FROM_PROJECT = [
  ["ownerId", "the owner"],
  ["departmentId", "the department"],
  ["reviewerId", "the reviewer"],
  ["requiresApproval", "the approval"],
] as const;

/** "The project also changed the owner and the reviewer." "" when it changed nothing. */
export function projectSentence(draft: TaskCreateDraft): string {
  const before = draft.beforeProject;
  if (!draft.projectId || !before) return "";
  const names = FROM_PROJECT.filter(
    ([field]) => draft.manual?.[field] === undefined && before[field] !== draft[field],
  ).map(([, name]) => name);
  if (!names.length) return "";
  const last = names.at(-1);
  return `The project also changed ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${last}` : last}.`;
}

/** Tags of the tasks this person can see, most used first (G-TASK-B07). */
export function usedTags(work: WorkData): string[] {
  const count = new Map<string, number>();
  for (const task of work.tasks)
    for (const tag of taskTags((task.tags ?? []).join(","))) count.set(tag, (count.get(tag) ?? 0) + 1);
  return [...count].sort(([a, first], [b, second]) => second - first || a.localeCompare(b)).map(([tag]) => tag);
}
