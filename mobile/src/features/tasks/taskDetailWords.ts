// M4-T05: the words of the task page and the review page, and what still stops a task. Pure.
import { deadlineLocalTime, companyDate } from "../../workDates";
import { taskStatus } from "../../taskPresentation";
import type { StatusName } from "../../ui/StatusBox";
import type { AppMessage } from "../shell/messages";
import type { TaskActivity, WorkTask } from "../shell/workspaceTypes";
import { sentenceOf } from "./taskErrors";
import { dueWords, isFinished } from "./taskGroups";
import { hoursText } from "./timeRules";

const LOOK: Record<string, StatusName> = {
  backlog: "backlog",
  todo: "todo",
  in_progress: "inProgress",
  blocked: "blocked",
  in_review: "review",
  done: "done",
  cancelled: "cancelled",
};
/** A status of a newer server gets the neutral shape and its own word. */
export const statusLookOf = (status: string): StatusName => LOOK[status] ?? "backlog";
/** On a task the word is "In review", not "Waiting for review" (G-TASK-D03). */
export const statusWordOf = (status: string) => taskStatus(status).label;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "20 Dec", in another year "20 Dec 2025". day: "2026-12-20" */
export function shortDay(day: string, today: string): string {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !MONTHS[month - 1] || !date) return day;
  return `${date} ${MONTHS[month - 1]}${day.slice(0, 4) === today.slice(0, 4) ? "" : ` ${year}`}`;
}
/** The day of an instant on the clock of the company: "3 Dec". */
export function instantDay(instant: string, zone: string, now: Date): string {
  const at = new Date(instant);
  return Number.isNaN(at.getTime()) ? "" : shortDay(companyDate(at, zone), companyDate(now, zone));
}
/** "today", "yesterday" or "3 Dec" */
export function daysAgo(instant: string, zone: string, now: Date): string {
  const at = new Date(instant);
  if (Number.isNaN(at.getTime())) return "";
  const day = companyDate(at, zone);
  if (day === companyDate(now, zone)) return "today";
  if (day === companyDate(new Date(now.getTime() - 86_400_000), zone)) return "yesterday";
  return instantDay(instant, zone, now);
}

interface Deadline {
  deadlineMode?: string;
  dueDate?: string;
  dueAt?: string;
}
/** "20 Dec", with a time "20 Dec, 4:30 pm". "" without a deadline. */
export function deadlineText({ deadlineMode, dueDate, dueAt }: Deadline, zone: string, now: Date): string {
  const today = companyDate(now, zone);
  if (deadlineMode === "timed" && dueAt && Number.isFinite(Date.parse(dueAt))) {
    const [hour, minute] = deadlineLocalTime(dueAt, zone).split(":");
    const clock = `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "am" : "pm"}`;
    return `${shortDay(companyDate(new Date(dueAt), zone), today)}, ${clock}`;
  }
  return dueDate ? shortDay(dueDate, today) : "";
}

/** The first fact: "Due 20 Dec" and "3 days late". A finished task shows only its date. */
export function dueFact(task: WorkTask, zone: string, now: Date): { label: string; value: string; late: boolean } {
  const day = deadlineText(task, zone, now);
  if (!day) return { label: "Due", value: "No date", late: false };
  if (isFinished(task)) return { label: "Due", value: day, late: false };
  const { text, late } = dueWords(task, zone, now);
  return { label: `Due ${day}`, value: late ? text : "On time", late };
}

/** The first deadline, only when it was moved. */
export function firstDeadline(task: WorkTask, zone: string, now: Date): string {
  const first = deadlineText(
    { deadlineMode: task.originalDeadlineMode, dueDate: task.originalDueDate, dueAt: task.originalDueAt },
    zone,
    now,
  );
  return first && first !== deadlineText(task, zone, now) ? first : "";
}

/** "6 hours, 4 hours logged" */
export function effortText(estimated = 0, logged = 0, provided = false): string {
  // Sums of 0.1 and 0.2 must not show as 0.30000000000000004
  const hours = Math.round(logged * 100) / 100;
  return [estimated || provided ? hoursText(estimated) : "", hours ? `${hoursText(hours)} logged` : ""].filter(Boolean).join(", ");
}

export interface StillOpen {
  checks: number;
  /** Tasks that must be done first, as far as this person can see them. */
  waiting: { id: string; title: string }[];
}
export function stillOpen(
  task: Pick<WorkTask, "checklist" | "dependencies">,
  tasks: readonly { id: string; title: string; status: string }[],
): StillOpen {
  return {
    checks: (task.checklist ?? []).filter(({ done }) => !done).length,
    waiting: (task.dependencies ?? []).flatMap((id) => {
      const other = tasks.find((one) => one.id === id);
      return other && other.status !== "done" ? [{ id, title: other.title }] : [];
    }),
  };
}

export function readyNote({ checks, waiting }: StillOpen, requiresApproval: boolean): string {
  if (checks) return checks === 1 ? "1 check left" : `${checks} checks left`;
  if (waiting.length)
    return waiting.length === 1 ? "Waiting for 1 other task" : `Waiting for ${waiting.length} other tasks`;
  return requiresApproval ? "Ready to send" : "Ready to complete";
}

/** Why the task cannot be sent or completed now. null: it can. */
export function missingMessage(open: StillOpen, task: Pick<WorkTask, "requiresApproval" | "reviewerId">): AppMessage | null {
  const verb = task.requiresApproval ? "submit" : "complete";
  if (open.checks)
    return {
      kind: "missing",
      title: open.checks === 1 ? "Finish the last check first" : "Finish every check first",
      detail: `Then you can ${verb} this task.`,
    };
  if (open.waiting.length)
    return {
      kind: "missing",
      title: `Waiting for ${open.waiting[0].title}`,
      detail: `Then you can ${verb} this task.`,
    };
  if (task.requiresApproval && !task.reviewerId)
    return { kind: "missing", title: "This task has no reviewer", detail: "Choose one with Edit, then submit it." };
  return null;
}

/** The server knows more: a check that somebody added, or a task that this person cannot see. */
export function refusedReason(error: unknown, requiresApproval: boolean): AppMessage | null {
  const said = sentenceOf(error);
  const detail = `Then you can ${requiresApproval ? "submit" : "complete"} this task.`;
  if (said.startsWith("Complete every checklist item"))
    return { kind: "missing", title: "Finish every check first", detail };
  if (said.startsWith("All required dependencies") || said.startsWith("A required dependency"))
    return { kind: "missing", title: "Another task must be finished first", detail: "Ask your manager." };
  if (said.startsWith("Assign a reviewer"))
    return { kind: "missing", title: "This task has no reviewer", detail: "Choose one with Edit, then submit it." };
  return null;
}

/** The server saves a decision as a comment: "[request changes] The photo is dark." */
export function commentWords(body: string): string {
  const [, decision, words] = /^\[(request changes|approve)\] ([\s\S]*)$/.exec(body) ?? [];
  return decision ? `${decision === "approve" ? "Accepted" : "Sent back"}: ${words}` : body;
}

/** The newest comment in one line, or null. */
export function newestComment(task: Pick<WorkTask, "comments">) {
  return (task.comments ?? []).reduce<NonNullable<WorkTask["comments"]>[number] | null>(
    (newest, one) => (!newest || (one.createdAt ?? "") >= (newest.createdAt ?? "") ? one : newest),
    null,
  );
}

/** A leader may decide in place of the reviewer. The words must say whose decision it is (G-TASK-D05). */
export const reviewNote = (
  { reviewerId }: Pick<WorkTask, "reviewerId">,
  me: string,
  nameOf: (id: string) => string | undefined,
): string =>
  !reviewerId || reviewerId === me ? "Waiting for your review" : `Waiting for ${nameOf(reviewerId) ?? "the reviewer"}`;

/** How the server writes it now, and how it wrote it before (task_audit.go). */
const SENT_FOR_REVIEW = /^Status changed from .+? to In review\.|→ in_review\b/;

/**
 * When the task was sent for review, from the history. "" when the history does not say it: the server does not
 * save this time yet (BE-TASK-01).
 */
export function sentForReviewAt(activities: readonly TaskActivity[] | undefined, taskId: string): string {
  let at = "";
  for (const one of activities ?? [])
    if (one.taskId === taskId && one.action === "task_updated" && SENT_FOR_REVIEW.test(one.detail) && one.createdAt > at)
      at = one.createdAt;
  return at;
}
