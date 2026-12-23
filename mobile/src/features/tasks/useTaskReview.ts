// M4-T09.1: the decision of the reviewer: accept the work, or send it back with a reason. Used by the old page
// and by the review page. The version of the task goes with the decision, so nobody decides about work that they
// have not seen.
import type { WorkTask } from "../shell/workspaceTypes";
import { canReviewTask } from "./taskRights";
import type { ActCallbacks, ActResult, TaskDetail } from "./useTaskDetail";
import type { ReviewDecision, TaskWorkspace } from "./types";

export const REASON_LIMIT = 10_000;

/** Names of the typed reason: in the texts of this run of the app, and in the list of unsaved forms. */
export const reviewDraft = (id: string) => `$task-review:${id}`;
export const reviewForm = (company: string, id: string) => `task/review:${company}:${id}`;

/** Is exactly this decision in the task? The server saves the reason as a comment of the reviewer. */
export function hasDecision(task: WorkTask, { decision, comment }: ReviewDecision, me: string | undefined) {
  if (decision === "approve") return task.status === "done";
  return (
    task.status === "in_progress" &&
    !!task.comments?.some((one) => one.userId === me && one.body === `[request changes] ${comment}`)
  );
}

/** @param careful true on the new page: after a lost answer the app looks at the task before it says "failed". */
export function useTaskReview(
  w: TaskWorkspace,
  { task, act, busy }: Pick<TaskDetail, "task" | "act" | "busy">,
  { careful = false }: { careful?: boolean } = {},
) {
  const canReview = canReviewTask(w.work, task);

  async function decide(
    decision: ReviewDecision["decision"],
    reason: string,
    on: Omit<ActCallbacks, "landed"> = {},
  ): Promise<ActResult> {
    const comment = reason.trim();
    if (!task || !canReview || (decision === "request_changes" && !comment)) return { kind: "nothing" };
    const change: ReviewDecision = { decision, comment };
    return act(task, change, {
      ...on,
      ...(careful ? { landed: (now: WorkTask) => hasDecision(now, change, w.work?.me.id) } : {}),
    });
  }

  return {
    canReview,
    busy,
    decide,
    accept: (on?: Omit<ActCallbacks, "landed">) => decide("approve", "", on),
    sendBack: (reason: string, on?: Omit<ActCallbacks, "landed">) => decide("request_changes", reason, on),
  };
}
