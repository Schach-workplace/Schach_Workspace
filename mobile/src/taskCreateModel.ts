import type { Person, WorkData } from "./Workspace";
import { canAdmin } from "./taskCollaboration";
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
};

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
      value: workDeadline(draft.dueDate, timed ? draft.wallTime : "", draft.timezone || zone, draft.instant),
      error: "",
      choices: [] as string[],
    };
  } catch (error) {
    return {
      value: null,
      error: (error as Error).message,
      choices: error instanceof DeadlineChoiceError ? error.candidates : [],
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
    description: draft.description.trim(),
    estimatedHours: Number(draft.estimatedHours.trim().replace(",", ".")),
    tags: [
      ...new Set(
        draft.tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      ),
    ],
  };
}

export function taskCreateHint(
  draft: TaskCreateDraft,
  deadline: ReturnType<typeof taskCreateDeadline>["value"],
) {
  if (!draft.title.trim()) return "Enter a task title to continue.";
  if (new TextEncoder().encode(draft.title.trim()).length > 240) return "Shorten the task title.";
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
  const payload = taskCreatePayload(draft, deadline);
  if (
    !Number.isFinite(payload.estimatedHours) ||
    payload.estimatedHours < 0 ||
    payload.estimatedHours > 100000
  )
    return "Enter estimated effort from 0 to 100,000 hours.";
  if (payload.tags.length > 30 || payload.tags.some((tag) => new TextEncoder().encode(tag).length > 60))
    return "Use up to 30 short tags of at most 60 bytes each.";
  if (draft.criterion.trim()) return "Add or clear the unfinished checklist item.";
  return "";
}
