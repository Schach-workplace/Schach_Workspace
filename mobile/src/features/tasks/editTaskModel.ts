// M4-T07.1: the values of the form "Edit task", which fields are locked for this person, what is wrong, and what is
// sent. Only changed fields go to the server: the server leaves out dependencies that this person cannot see, so
// sending an unchanged list would delete them. The page itself waits for its drawing (EditTask).
import { canEditTaskDefinition } from "../../../../shared/taskDefinition";
import { taskEffort, taskFieldsError, taskTitleError } from "../../../../shared/taskValidation";
import { canStructureTask, type CollaborationData } from "../../taskCollaboration";
import { deadlineLocalTime, workDeadline } from "../../workDates";
import type { WorkTask } from "../shell/workspaceTypes";
import { canRepeat, REPEAT_NEEDS_ALL_DAY } from "./taskRepeat";
import type { TaskChange } from "./types";

export interface EditTaskValues {
  title: string;
  description: string;
  startDate: string;
  priority: string;
  effort: string;
  /** Only without a checklist: with one, the server counts. */
  progress: string;
  tags: string[];
  checklist: { id: string; text: string; done: boolean }[];
  collaborators: string[];
  dueDate: string;
  dueTime: string; // "" is the whole day
  dueTimezone: string;
  deadlineReason: string;
  ownerId: string;
  departmentId: string;
  projectId: string;
  parentId: string;
  dependencies: string[];
  reviewerId: string;
  requiresApproval: boolean;
  recurrence: string;
}
export type EditField = keyof EditTaskValues;
export type EditLocks = Partial<Record<EditField, string>>;
export interface EditProblem {
  field: EditField;
  text: string;
}

const numberText = (value: number | undefined) => (value ? String(value) : "");

/** @param zone of the company, for a new time on a task without one. */
export function editStart(task: WorkTask, zone: string): EditTaskValues {
  const timed = task.deadlineMode === "timed" && !!task.dueAt;
  const dueTimezone = (timed && task.dueTimezone) || zone;
  return {
    title: task.title,
    description: task.description ?? "",
    startDate: task.startDate ?? "",
    priority: task.priority || "medium",
    effort: numberText(task.estimatedHours),
    progress: String(task.progress ?? 0),
    tags: [...(task.tags ?? [])],
    checklist: (task.checklist ?? []).map((item) => ({ ...item })),
    collaborators: [...(task.collaborators ?? [])],
    dueDate: task.dueDate ?? "",
    dueTime: timed ? deadlineLocalTime(task.dueAt, dueTimezone) : "",
    dueTimezone,
    deadlineReason: "",
    ownerId: task.ownerId,
    departmentId: task.departmentId ?? "",
    projectId: task.projectId ?? "",
    parentId: task.parentId ?? "",
    dependencies: [...(task.dependencies ?? [])],
    reviewerId: task.reviewerId ?? "",
    requiresApproval: !!task.requiresApproval,
    recurrence: task.recurrence || "none",
  };
}

const DEFINITION = ["title", "description", "startDate"] as const;
const STRUCTURE = [
  "ownerId",
  "departmentId",
  "projectId",
  "parentId",
  "dependencies",
  "reviewerId",
  "requiresApproval",
  "recurrence",
] as const;

/** The fields that this person cannot change, each with the sentence that says who can. */
export function editLocks(work: CollaborationData, task: WorkTask): EditLocks {
  const locks: EditLocks = {};
  if (!canEditTaskDefinition(work.me.id, task))
    for (const field of DEFINITION) locks[field] = "Only the person who gave you this task can change this.";
  if (task.requiresApproval) {
    locks.requiresApproval = "Approval cannot be switched off again.";
    if (task.ownerId === work.me.id) locks.reviewerId = "You cannot change the reviewer of your own task.";
  }
  if (!canStructureTask(work, task))
    for (const field of STRUCTURE) locks[field] = "Only your manager can change this.";
  if (task.checklist?.length) locks.progress = "The checklist counts the progress.";
  return locks;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const cleanChecklist = (items: EditTaskValues["checklist"]) =>
  items.map((item) => ({ ...item, text: item.text.trim() }));

/** With a new day or time the person must say why. */
export function deadlineChanged(values: EditTaskValues, task: WorkTask, zone: string): boolean {
  const start = editStart(task, zone);
  return (
    values.dueDate !== start.dueDate ||
    values.dueTime !== start.dueTime ||
    (!!values.dueTime && values.dueTimezone !== start.dueTimezone)
  );
}

export const REASON_LIMIT = 4000;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * What is wrong, the first thing first. Empty: the change may be sent.
 * @param today of the company. An old deadline may stay, but a new one is today or later.
 */
export function editProblems(
  values: EditTaskValues,
  task: WorkTask,
  { zone, today, selectedInstant }: { zone: string; today: string; selectedInstant?: string },
): EditProblem[] {
  const problems: EditProblem[] = [];
  const check = (field: EditField, text: string) => {
    if (text) problems.push({ field, text });
  };
  check("title", taskTitleError(values.title));
  check("description", taskFieldsError({ description: values.description }));
  const moved = deadlineChanged(values, task, zone);
  if (moved) {
    if (values.dueDate && values.dueDate !== task.dueDate && values.dueDate < today)
      check("dueDate", "Pick today or a day after.");
    else if (values.dueTime && !values.dueDate) check("dueDate", "Pick a date for this time.");
    else if (values.dueDate)
      try {
        workDeadline(values.dueDate, values.dueTime, values.dueTimezone, selectedInstant);
      } catch (error) {
        check(values.dueTime ? "dueTime" : "dueDate", messageOf(error));
      }
    if (!values.deadlineReason.trim()) check("deadlineReason", "Write why the deadline changes.");
    else if (new TextEncoder().encode(values.deadlineReason.trim()).length > REASON_LIMIT)
      check("deadlineReason", "Make the reason shorter.");
  }
  if (values.startDate && values.dueDate && values.startDate > values.dueDate)
    check("startDate", "The start date cannot be after the deadline.");
  check("effort", taskFieldsError({ estimatedHours: taskEffort(values.effort) }));
  check("tags", taskFieldsError({ tags: values.tags }));
  check("checklist", taskFieldsError({ checklist: values.checklist }));
  if (!values.checklist.length) {
    const progress = taskEffort(values.progress);
    if (!(progress >= 0 && progress <= 100)) check("progress", "Write a number from 0 to 100.");
  }
  if (values.recurrence !== "none" && !values.dueDate)
    check("recurrence", "Pick a deadline first. A repeating task needs one.");
  else if (!canRepeat(values.dueTime ? "timed" : "all_day", values.recurrence))
    check("recurrence", REPEAT_NEEDS_ALL_DAY);
  if (values.requiresApproval && !values.reviewerId) check("reviewerId", "Choose a reviewer.");
  else if (values.requiresApproval && values.reviewerId === values.ownerId)
    check("reviewerId", "The reviewer cannot be the owner.");
  return problems;
}

/** What the server gets: only fields that are different and not locked. Empty: nothing to save. */
export function editChange(
  values: EditTaskValues,
  task: WorkTask,
  locks: EditLocks,
  { zone, selectedInstant }: { zone: string; selectedInstant?: string },
): TaskChange {
  const start = editStart(task, zone);
  const change: TaskChange = {};
  const put = <F extends keyof TaskChange>(field: EditField, name: F, value: TaskChange[F], before: unknown) => {
    if (!locks[field] && !same(value, before)) change[name] = value;
  };
  put("title", "title", values.title.trim(), start.title);
  put("description", "description", values.description, start.description);
  put("startDate", "startDate", values.startDate, start.startDate);
  put("priority", "priority", values.priority, start.priority);
  put("effort", "estimatedHours", taskEffort(values.effort), task.estimatedHours ?? 0);
  if (!values.checklist.length) put("progress", "progress", taskEffort(values.progress), task.progress ?? 0);
  put("tags", "tags", values.tags, start.tags);
  put("checklist", "checklist", cleanChecklist(values.checklist), start.checklist);
  put("collaborators", "collaborators", values.collaborators, start.collaborators);
  put("ownerId", "ownerId", values.ownerId, start.ownerId);
  put("departmentId", "departmentId", values.departmentId, start.departmentId);
  put("projectId", "projectId", values.projectId, start.projectId);
  put("parentId", "parentId", values.parentId, start.parentId);
  put("dependencies", "dependencies", values.dependencies, start.dependencies);
  put("reviewerId", "reviewerId", values.reviewerId, start.reviewerId);
  put("requiresApproval", "requiresApproval", values.requiresApproval, start.requiresApproval);
  put("recurrence", "recurrence", values.recurrence, start.recurrence);
  if (deadlineChanged(values, task, zone))
    Object.assign(
      change,
      values.dueDate
        ? workDeadline(values.dueDate, values.dueTime, values.dueTimezone, selectedInstant)
        : { dueDate: "", deadlineMode: "all_day", dueAt: "", dueTimezone: "" },
      { deadlineChangeReason: values.deadlineReason.trim() },
    );
  return change;
}
