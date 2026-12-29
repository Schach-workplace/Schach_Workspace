// M4-T07.1: the values of the form "Edit task", which fields are locked for this person, what is wrong, and what is
// sent. Only changed fields go to the server: the server leaves out dependencies that this person cannot see, so
// sending an unchanged list would delete them.
import { canEditTaskDefinition } from "../../../../shared/taskDefinition";
import { effortSplit, hourInputs, taskEffort, taskFieldsError, taskTitleError } from "../../../../shared/taskValidation";
import { canStructureTask, type CollaborationData } from "../../taskCollaboration";
import { DeadlineChoiceError, deadlineLocalTime, workDeadline } from "../../workDates";
import type { WorkTask } from "../shell/workspaceTypes";
import { canRepeat, REPEAT_NEEDS_ALL_DAY } from "./taskRepeat";
import type { TaskChange } from "./types";

export interface EditTaskValues {
  title: string;
  description: string;
  startDate: string;
  priority: string;
  allocations?: Record<string, string>;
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
/** What was typed stays in the memory of the app under this name until it is saved. */
export const editForm = (company: string, taskId: string) => `task/edit:${company}:${taskId}`;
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
    effort: task.estimateProvided && !task.estimatedHours ? "0" : numberText(task.estimatedHours),
    allocations: hourInputs(task.collaboratorHours),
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

const DEADLINE: readonly EditField[] = ["dueDate", "dueTime", "dueTimezone"];

/** The fields that this person changed. The day, the time and the time zone are one change. */
export function editedFields(values: EditTaskValues, task: WorkTask, zone: string): EditField[] {
  const start = editStart(task, zone);
  const fields = (Object.keys(start) as EditField[]).filter(
    (field) =>
      field !== "deadlineReason" &&
      !DEADLINE.includes(field) &&
      !(field === "progress" && values.checklist.length) &&
      !same(values[field], start[field]),
  );
  return deadlineChanged(values, task, zone) ? [...fields, "dueDate"] : fields;
}

const wordsOf = (items: EditTaskValues["checklist"]) => items.map(({ id, text }) => [id, text]);

/** Both lists count: what was added, renamed and removed here and there. A tick is always the one of the server. */
function mergeChecks(
  mine: EditTaskValues["checklist"],
  before: EditTaskValues["checklist"],
  now: EditTaskValues["checklist"],
): EditTaskValues["checklist"] {
  const was = new Map(before.map(({ id, text }) => [id, text]));
  const is = new Map(now.map((item) => [item.id, item]));
  return [
    ...mine.flatMap((item) => {
      const theirs = is.get(item.id);
      const untouched = was.get(item.id) === item.text;
      if (theirs) return [untouched ? theirs : { ...item, done: theirs.done }];
      return untouched ? [] : [item];
    }),
    ...now.filter(({ id }) => !was.has(id)),
  ];
}

/**
 * Somebody else saved the task while this form was open. What was typed here stays, everything else becomes new.
 * theirs: the fields that the other person changed, to mark them.
 */
export function rebaseEdit(
  values: EditTaskValues,
  { before, now, locks, zone }: { before: WorkTask; now: WorkTask; locks: EditLocks; zone: string },
): { values: EditTaskValues; theirs: EditField[] } {
  const old = editStart(before, zone);
  const fresh = editStart(now, zone);
  const next: EditTaskValues = { ...fresh, deadlineReason: values.deadlineReason };
  const keep = <F extends EditField>(field: F) => {
    if (!locks[field]) next[field] = values[field];
  };
  for (const field of editedFields(values, before, zone)) {
    if (field === "checklist") next.checklist = mergeChecks(values.checklist, old.checklist, fresh.checklist);
    else if (field === "dueDate") for (const part of DEADLINE) keep(part);
    else keep(field);
  }
  const theirs = editedFields(fresh, before, zone).filter((field) => {
    if (field === "checklist") return !same(wordsOf(old.checklist), wordsOf(fresh.checklist));
    // After a lost answer the new value can be the own one
    return field === "dueDate" ? deadlineChanged(next, now, zone) || !deadlineChanged(values, before, zone) : !same(values[field], fresh[field]);
  });
  return { values: next, theirs };
}

/** Is this change in the task now? For an answer that got lost. */
export const editLanded = (change: TaskChange, task: WorkTask): boolean =>
  (Object.keys(change) as (keyof TaskChange)[]).every((field) =>
    field === "dueAt"
      ? (Date.parse(change.dueAt ?? "") || 0) === (Date.parse(task.dueAt) || 0)
      : same(change[field], task[field]),
  );

export const REASON_LIMIT = 4000;

const TIME_TWICE = "Choose one of the two times.";
const NO_SUCH_TIME = "This time does not exist on that day. Choose another time.";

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
  // The shared rules decide; their sentences name bytes, so the form has its own
  if (taskTitleError(values.title))
    check("title", values.title.trim() ? "Use at most 240 characters." : "Give the task a title.");
  if (!values.ownerId) check("ownerId", "Choose an owner.");
  check("description", taskFieldsError({ description: values.description }) && "Make this text shorter.");
  const moved = deadlineChanged(values, task, zone);
  if (moved) {
    if (values.dueDate && values.dueDate !== task.dueDate && values.dueDate < today)
      check("dueDate", "Pick today or a day after.");
    else if (values.dueTime && !values.dueDate) check("dueDate", "Pick a date for this time.");
    else if (values.dueDate)
      try {
        workDeadline(values.dueDate, values.dueTime, values.dueTimezone, selectedInstant);
      } catch (error) {
        if (!values.dueTime) check("dueDate", "Pick a day.");
        else check("dueTime", error instanceof DeadlineChoiceError ? TIME_TWICE : NO_SUCH_TIME);
      }
    if (!values.deadlineReason.trim()) check("deadlineReason", "Write why the deadline changes.");
    else if (new TextEncoder().encode(values.deadlineReason.trim()).length > REASON_LIMIT)
      check("deadlineReason", "Make the reason shorter.");
  }
  if (values.startDate && values.dueDate && values.startDate > values.dueDate)
    check("startDate", "The start date cannot be after the deadline.");
  check("effort", taskFieldsError({ estimatedHours: taskEffort(values.effort) }) && "Write a number from 0 to 100,000.");
  const split = effortSplit(values.effort, values.ownerId, values.collaborators, values.allocations);
  if (split.error) check("effort", split.error);
  check("tags", taskFieldsError({ tags: values.tags }) && "Use at most 30 short tags.");
  check(
    "checklist",
    taskFieldsError({ checklist: values.checklist }) &&
      (values.checklist.length > 100 ? "A task can have at most 100 checks." : "Every check needs a short text."),
  );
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
  const shares = effortSplit(values.effort, values.ownerId, values.collaborators, values.allocations);
  put("effort", "collaboratorHours", shares.collaboratorHours, task.collaboratorHours ?? {});
  put("effort", "estimateProvided", !!values.effort.trim(), !!start.effort.trim());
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
