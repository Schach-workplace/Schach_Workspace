// M4-T05.2: what a person may do with a task in each of the 7 statuses. The same rules as on the server
// (backend/platform/permissions.go, task_mutations.go, tasks.go, collaboration.go). The server decides; this
// only decides which controls the app shows.
import { canEditTaskDefinition } from "../../../../shared/taskDefinition";
import {
  canAdmin,
  canEditTask,
  canStructureTask,
  taskCollaborationRights,
  type CollaborationData,
  type CollaborationTask,
} from "../../taskCollaboration";

export type RightsTask = CollaborationTask & { status: string; requiresApproval?: boolean };

/** Done or cancelled. It can only be opened again, and people can still write and log time. */
export const isClosed = (status: string) => status === "done" || status === "cancelled";

/**
 * The reviewer, or a leader. Never the owner of the task, also not when the owner is the founder.
 */
export function canReviewTask(work: CollaborationData | null | undefined, task: RightsTask | null | undefined) {
  return (
    !!work &&
    !!task &&
    work.me.role !== "viewer" &&
    task.status === "in_review" &&
    task.ownerId !== work.me.id &&
    (task.reviewerId === work.me.id || canAdmin(work))
  );
}

/** The other statuses that the sheet Change status offers. Done and In review have their own button. */
export const CHOOSABLE = ["todo", "in_progress", "blocked", "backlog", "cancelled"] as const;
export type ChoosableStatus = (typeof CHOOSABLE)[number];

export function taskRights(work: CollaborationData, task: RightsTask) {
  const { status } = task;
  const member = work.me.role !== "viewer";
  const mayEdit = canEditTask(work, task);
  const open = !isClosed(status);
  const edit = mayEdit && open;
  const { comment, nudge, logTime } = taskCollaborationRights(work, task);
  return {
    viewer: !member,
    /** Change values, tick checks, change the status. */
    edit,
    /** Title, what to do and start date. */
    definition: edit && canEditTaskDefinition(work.me.id, task),
    /** Owner, department, project, links, reviewer, approval, repeat. */
    structure: edit && canStructureTask(work, task),
    /** The orange button: to the reviewer, or to Done when no approval is needed. */
    submit: edit && status !== "in_review" && !!task.requiresApproval,
    complete: edit && status !== "in_review" && !task.requiresApproval,
    takeBack: mayEdit && status === "in_review",
    reopen: mayEdit && !open,
    review: canReviewTask(work, task),
    comment,
    /** Nobody asks themselves for an update. */
    nudge,
    /** Also on a finished task. */
    logTime,
    /** Everyone who may log time: editors, helpers and the reviewer (G-TASK-A01). Not on a finished task. */
    addFiles: logTime && status !== "done",
    /** Viewers cannot start chats. */
    discuss: member,
  };
}

export type TaskRights = ReturnType<typeof taskRights>;
