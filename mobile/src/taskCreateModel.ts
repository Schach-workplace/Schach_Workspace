import type { Person, WorkData } from "./Workspace";
import { pendingChecklistError, taskEffort, taskFieldsError, taskTags, taskTitleError } from "../../shared/taskValidation";
import type { ProjectDetail, TaskTemplateView, TemplatePreview } from "../../shared/business/types";
import { canRepeat, REPEAT_NEEDS_ALL_DAY } from "./features/tasks/taskRepeat";
import { canAdmin, ownsScope } from "./taskCollaboration";
import { companyDate, DeadlineChoiceError, workDeadline } from "./workDates";

export type TaskCreateDraft = {
  title: string;
  description: string;
  ownerId: string;
  reviewerId: string;
  requiresApproval: boolean;
  departmentId: string;
  projectId: string;
  status: string;
  priority: string;
  startDate: string;
  dueDate: string;
  deadlineMode: "all_day" | "timed";
  wallTime: string;
  timezone: string;
  instant: string;
  estimatedHours: string;
  checklist: { id: string; text: string; done: boolean }[];
  criterion: string;
  dependencies: string[];
  parentId: string;
  collaborators: string[];
  recurrence: string;
  tags: string;
  // Only in the in-memory draft. Project defaults never overwrite explicit choices.
  beforeProject?: Assignment;
  manual?: Partial<Assignment>;
  // The template that filled the form, and the people it could not decide.
  template?: { id: string; name: string };
  undecided?: ("owner" | "reviewer")[];
};

type Assignment = Pick<TaskCreateDraft, "ownerId" | "departmentId" | "reviewerId" | "requiresApproval">;

export function projectAssignment(draft: TaskCreateDraft, work: WorkData, project?: ProjectDetail["project"]) {
  const { ownerId, departmentId, reviewerId, requiresApproval, manual } = draft;
  const prior = draft.beforeProject ?? { ownerId, departmentId, reviewerId, requiresApproval };
  if (!project) return { ...prior, ...manual, projectId: "", beforeProject: undefined };
  const suggested = project.taskOwnerPolicy === "fixed"
    ? project.defaultTaskOwnerId
    : project.taskOwnerPolicy === "project_owner" ? project.ownerId : work.me.id;
  const owner = work.people.find((p) => p.active && p.id === suggested && ownsScope(work, p.id));
  const assigned = manual?.ownerId ?? owner?.id ?? prior.ownerId;
  const assignedOwner = work.people.find((p) => p.id === assigned);
  const reviewer = work.people.find((p) => p.active && p.id === project.defaultReviewerId &&
    p.role !== "viewer" && p.id !== assigned);
  return {
    projectId: project.id,
    beforeProject: prior,
    ownerId: assigned,
    departmentId: assignedOwner ? taskOwnerDefaults(assignedOwner, work).departmentId : prior.departmentId,
    reviewerId: reviewer?.id ?? "",
    requiresApproval: !!(project.defaultRequiresApproval || reviewer),
    ...manual,
  };
}

export function taskOwnerDefaults(person: Person, work: WorkData) {
  const suggested = person.managerId || work.departments?.find((d) => d.id === person.departmentId)?.headId;
  const reviewer = work.people.find(
    (p) => p.id === suggested && p.active && p.role !== "viewer" && p.id !== person.id,
  );
  return {
    ownerId: person.id,
    departmentId: (canAdmin(work) ? person.departmentId : work.me.departmentId) || "",
    reviewerId: reviewer?.id ?? "",
    requiresApproval: !!reviewer,
  };
}

export function newTaskDraft(work: WorkData): TaskCreateDraft {
  return {
    ...taskOwnerDefaults(work.me, work),
    title: "",
    description: "",
    projectId: "",
    status: "todo",
    priority: "medium",
    startDate: companyDate(new Date(), work.company.timezone || "Asia/Kolkata"),
    dueDate: "",
    deadlineMode: "all_day",
    wallTime: "16:00",
    timezone: "",
    instant: "",
    estimatedHours: "0",
    checklist: [],
    criterion: "",
    dependencies: [],
    parentId: "",
    collaborators: [],
    recurrence: "none",
    tags: "",
  };
}

/** The new form fills in nothing that the person should decide (G-TASK-D13). newTaskDraft goes with the old form. */
export const emptyTaskDraft = (work: WorkData): TaskCreateDraft => ({
  ...newTaskDraft(work),
  startDate: "",
  wallTime: "",
  estimatedHours: "",
});

export function taskCreateDeadline(draft: TaskCreateDraft, zone: string) {
  try {
    const timed = draft.deadlineMode === "timed";
    if (timed && draft.dueDate && !draft.wallTime) throw Error("Choose a commitment time.");
    return {
      value: workDeadline(draft.dueDate, timed ? draft.wallTime : "", draft.timezone || zone),
      error: "",
      choices: [] as string[],
    };
  } catch (error) {
    const choices = error instanceof DeadlineChoiceError ? error.candidates : [];
    if (choices.includes(draft.instant)) {
      return {
        value: workDeadline(draft.dueDate, draft.wallTime, draft.timezone || zone, draft.instant),
        error: "",
        choices,
      };
    }
    return {
      value: null,
      error: (error as Error).message,
      choices,
    };
  }
}

export function taskCreatePayload(
  draft: TaskCreateDraft,
  deadline: ReturnType<typeof taskCreateDeadline>["value"],
) {
  return {
    ownerId: draft.ownerId,
    reviewerId: draft.reviewerId,
    requiresApproval: draft.requiresApproval,
    departmentId: draft.departmentId,
    projectId: draft.projectId,
    parentId: draft.parentId,
    status: draft.status,
    priority: draft.priority,
    startDate: draft.startDate,
    recurrence: draft.recurrence,
    checklist: draft.checklist,
    dependencies: draft.dependencies,
    collaborators: draft.collaborators,
    ...deadline,
    title: draft.title.trim(),
    description: draft.description,
    estimatedHours: taskEffort(draft.estimatedHours),
    tags: taskTags(draft.tags),
  };
}

/** What stops the old form of WorkScreen.tsx. The new form uses taskCreateProblems. */
export function taskCreateHint(
  draft: TaskCreateDraft,
  deadline: ReturnType<typeof taskCreateDeadline>["value"],
) {
  const titleError = taskTitleError(draft.title);
  if (titleError) return titleError;
  if (!draft.ownerId) return "Choose an accountable owner.";
  if (!deadline) return "Choose a valid deadline.";
  if (draft.startDate) {
    try {
      workDeadline(draft.startDate, "", "UTC");
    } catch {
      return "Choose a valid start date.";
    }
    if (draft.startDate > draft.dueDate) return "The start date must be on or before the deadline.";
  }
  if ((draft.requiresApproval && !draft.reviewerId) || draft.reviewerId === draft.ownerId)
    return "Choose a reviewer other than the owner.";
  return taskFieldsError(taskCreatePayload(draft, deadline)) ||
    pendingChecklistError(draft.criterion, draft.checklist.length);
}

/** The places of the form that can have an error, from top to bottom. */
export type TaskField =
  | "title" | "owner" | "deadline" | "time" | "instant"
  | "outcome" | "checklist" | "tags"
  | "dependencies"
  | "startDate" | "effort" | "recurrence"
  | "reviewer" | "collaborators";

export type TaskProblem = {
  field: TaskField;
  error: string; // under the field: "Give the task a title."
  missing?: string; // on the strip: "Title is missing". Without it the value is there, but wrong
};

/** Everything that stops the task, in the order of the form. Empty: it can be sent. */
export function taskCreateProblems(
  draft: TaskCreateDraft,
  deadline: ReturnType<typeof taskCreateDeadline>,
  today: string, // of the company
): TaskProblem[] {
  const found: TaskProblem[] = [];
  const wrong = (field: TaskField, error: string) => found.push({ field, error });
  const missing = (field: TaskField, error: string, note: string) => found.push({ field, error, missing: note });
  const timed = draft.deadlineMode === "timed";

  if (!draft.title.trim()) missing("title", "Give the task a title.", "Title is missing");
  else if (taskTitleError(draft.title)) wrong("title", "Use at most 240 characters.");

  if (!draft.ownerId) missing("owner", "Choose an owner.", "Owner is missing");

  if (!draft.dueDate) missing("deadline", "Choose a deadline.", "Deadline is missing");
  else if (draft.dueDate < today) wrong("deadline", "This day is over. Choose today or a later day.");
  if (timed && !draft.wallTime)
    missing("time", "Choose the time, or set the deadline to all day.", "Time is missing");
  else if (draft.dueDate && !deadline.value) {
    if (deadline.choices.length) missing("instant", "Choose one of the two times.", "One of two times is missing");
    else wrong(timed ? "time" : "deadline", timed
      ? "This time does not exist on this day. Choose another time."
      : "Choose another day.");
  }

  if (taskFieldsError({ description: draft.description })) wrong("outcome", "This text is too long. Make it shorter.");
  const pending = pendingChecklistError(draft.criterion, draft.checklist.length);
  if (pending) wrong("checklist", "Add or clear the check you started to write.");
  else if (taskFieldsError({ checklist: draft.checklist }))
    wrong("checklist", "Use at most 100 checks, each with at most 500 characters.");
  if (taskFieldsError({ tags: taskTags(draft.tags) })) wrong("tags", "Use at most 30 short tags.");
  if (draft.dependencies.length > 100) wrong("dependencies", "Choose at most 100 tasks.");

  if (draft.startDate && draft.dueDate && draft.startDate > draft.dueDate)
    wrong("startDate", "The task cannot start after its deadline. Choose an earlier day.");
  if (taskFieldsError({ estimatedHours: taskEffort(draft.estimatedHours) }))
    wrong("effort", "Write the hours as a number from 0 to 100,000.");
  if (!canRepeat(draft.deadlineMode, draft.recurrence)) wrong("recurrence", REPEAT_NEEDS_ALL_DAY);

  if (draft.reviewerId && draft.reviewerId === draft.ownerId)
    wrong("reviewer", "The owner cannot approve their own work. Choose another reviewer.");
  else if (!draft.reviewerId && (draft.requiresApproval || draft.undecided?.includes("reviewer")))
    missing("reviewer", "Choose a reviewer.", "Reviewer is missing");
  if (draft.collaborators.length > 100) wrong("collaborators", "Choose at most 100 people.");
  return found;
}

/** The first thing that is not right, for the strip beside Create task. */
export const problemNote = (problems: readonly TaskProblem[]) =>
  problems.length ? (problems[0].missing ?? "Check the red text") : "Ready";

/**
 * Fills the form with what the server made of a template. What the template says counts like a choice of
 * the person, so a project does not change it. Without a word about people the rules of the form stay.
 */
export function templateDraft(
  draft: TaskCreateDraft,
  work: WorkData,
  template: TaskTemplateView,
  { fields, unresolved }: TemplatePreview,
  newId: () => string,
): TaskCreateDraft {
  const text = (name: string) => (typeof fields[name] === "string" ? (fields[name] as string) : "");
  const tags = Array.isArray(fields.tags) ? fields.tags.filter((tag) => typeof tag === "string") : [];
  const undecided: TaskCreateDraft["undecided"] = [];
  if (unresolved.includes("ownerId")) undecided.push("owner");
  if (unresolved.includes("reviewerId")) undecided.push("reviewer");

  const ownerId = undecided.includes("owner") ? "" : text("ownerId");
  const owner = work.people.find((person) => person.active && person.id === ownerId);
  const manual: Partial<Assignment> = {};
  // "actor" is the person who fills the form, as in a form without a template
  if (owner && template.defaults.ownerPolicy !== "actor") manual.ownerId = owner.id;
  if (text("departmentId")) manual.departmentId = text("departmentId");
  if (text("reviewerId") || undecided.includes("reviewer")) {
    manual.reviewerId = undecided.includes("reviewer") ? "" : text("reviewerId");
    manual.requiresApproval = fields.requiresApproval === true;
  }
  const usual = owner
    ? taskOwnerDefaults(owner, work)
    : { ...taskOwnerDefaults(work.me, work), ownerId: "", reviewerId: "", requiresApproval: false };
  const dueDate = text("dueDate");
  return {
    ...draft,
    ...usual,
    ...manual,
    manual,
    beforeProject: draft.projectId ? usual : undefined,
    template: { id: template.id, name: template.name },
    undecided,
    title: text("title"),
    description: text("description"),
    priority: text("priority") || "medium",
    status: text("status") || "todo",
    estimatedHours: typeof fields.estimatedHours === "number" && fields.estimatedHours > 0
      ? String(fields.estimatedHours)
      : "",
    tags: tags.join(", "),
    checklist: (template.defaults.checklist ?? []).map((words) => ({ id: newId(), text: words, done: false })),
    criterion: "",
    ...(dueDate ? { dueDate, deadlineMode: "all_day" as const, wallTime: "", instant: "" } : {}),
  };
}
