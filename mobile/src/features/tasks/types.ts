// The types that the task pages share. Only types, so that every test can import this file.
import type { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkTask } from "../shell/workspaceTypes";

/**
 * What the task hooks need from the app data. They get it as an argument, so that the old page and the new
 * page can both use them.
 */
export type TaskWorkspace = Pick<
  ReturnType<typeof useWorkspace>,
  "company" | "session" | "work" | "foreground" | "policyEpoch" | "recordEpoch" | "refresh"
>;

/** People of the files, also people who left the company and are not in the list of people any more. */
export type TaskPerson = { id: string; name: string };

export type TaskFile = WorkTask["attachments"][number] & { mimeType?: string };

export interface TaskDetailResponse {
  task: WorkTask;
  people?: TaskPerson[];
}

export type TaskChange = Partial<
  Pick<
    WorkTask,
    | "title"
    | "description"
    | "checklist"
    | "status"
    | "priority"
    | "progress"
    | "estimatedHours"
    | "blockerReason"
    | "ownerId"
    | "departmentId"
    | "projectId"
    | "reviewerId"
    | "requiresApproval"
    | "tags"
    | "recurrence"
    | "parentId"
    | "dependencies"
    | "collaborators"
    | "startDate"
    | "dueDate"
    | "deadlineMode"
    | "dueAt"
    | "dueTimezone"
    | "deadlineChangeReason"
  >
>;

export interface ReviewDecision {
  decision: "approve" | "request_changes";
  comment: string;
}
