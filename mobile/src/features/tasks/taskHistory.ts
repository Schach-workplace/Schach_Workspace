// M4-T08.2: the words of the page Comments and history. Pure.
import { describeActivity } from "../../../../shared/taskActivity";
import type { TaskActivity, WorkTask } from "../shell/workspaceTypes";
import { commentWords, deadlineText } from "./taskDetailWords";

export const NOBODY = "Somebody who left";

type Where = { nameOf: (id: string) => string | undefined; zone: string; now: Date };

/** "20 Dec, 4:30 pm" on the clock of the company. */
const momentText = (instant: string | undefined, { zone, now }: Where) =>
  deadlineText({ deadlineMode: "timed", dueAt: instant }, zone, now);

export interface CommentView {
  id: string;
  userId: string;
  name: string;
  time: string;
  text: string;
  /** The answer of the reviewer is saved as a comment. */
  decision?: "Sent back" | "Accepted";
}

/** The oldest first, like a chat: the newest stands above the field. */
export function commentsOf(task: Pick<WorkTask, "comments">, where: Where): CommentView[] {
  return [...(task.comments ?? [])]
    .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""))
    .map(({ id, userId = "", createdAt, body }) => {
      const words = commentWords(body);
      const decision = words === body ? undefined : words.startsWith("Accepted: ") ? "Accepted" : "Sent back";
      return {
        id,
        userId,
        name: where.nameOf(userId) ?? NOBODY,
        time: momentText(createdAt, where),
        text: decision ? words.slice(decision.length + 2) : body,
        ...(decision ? { decision } : {}),
      };
    });
}

// The sentences are shared with the website. Some of their words are hard to read on a phone
const TITLES: Record<string, string> = {
  review_request_changes: "Sent back",
  review_approve: "Accepted the work",
  evidence_uploaded: "Added a file",
  evidence_added: "Added a file",
  schedule_applied: "Moved the dates",
  recurrence_created: "Made the next task",
  recurrence_blocked: "The next task was not made",
  work_request_scheduled: "Planned the request",
};
const FIELDS: readonly [string, string][] = [
  ["accountable owner", "owner"],
  ["outcome and context", "outcome"],
  ["progress estimate", "progress"],
  ["estimated effort", "effort"],
  ["acceptance checklist", "checklist"],
  ["repeat schedule", "recurrence"],
  ["independent approval requirement", "approval"],
];
const SAVED = "Fields included in the save — ";

function detailOf(detail: string): string {
  if (detail.startsWith(SAVED))
    return FIELDS.reduce((words, [hard, easy]) => words.replace(hard, easy), `Changed: ${detail.slice(SAVED.length)}`);
  return commentWords(detail)
    .replace("Deadline change reason — ", "Reason: ")
    .replace("Original deadline — ", "First deadline: ");
}

export interface HistoryLine {
  id: string;
  title: string;
  person: string;
  time: string;
  detail?: string;
}

/** The newest first. complete: the first line of the task is there, so nothing older is missing. */
export function historyOf(
  activities: readonly TaskActivity[] | undefined,
  taskId: string,
  where: Where,
): { lines: HistoryLine[]; complete: boolean } {
  const own = (activities ?? []).filter((one) => one.taskId === taskId);
  return {
    complete: own.some(({ action }) => action === "task_created"),
    lines: own
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(({ id, userId, action, detail, createdAt }) => {
        const words = describeActivity(action, detail);
        return {
          id,
          title: TITLES[action] ?? words.label.charAt(0).toUpperCase() + words.label.slice(1),
          person: where.nameOf(userId) ?? NOBODY,
          time: momentText(createdAt, where),
          detail: detailOf(words.detail) || undefined,
        };
      }),
  };
}
