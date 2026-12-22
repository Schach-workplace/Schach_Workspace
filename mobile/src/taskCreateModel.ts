import type { Person, WorkData } from "./Workspace";
import { pendingChecklistError, taskEffort, taskFieldsError, taskTags, taskTitleError } from "../../shared/taskValidation";
import type { ProjectDetail } from "./execution";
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
