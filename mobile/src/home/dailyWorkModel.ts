import { compareTasks, isTaskLate } from "../../../shared/taskFilters";
import { workspaceHomeView } from "../../../shared/workspaceNavigation";
import { workFocusReasons } from "../workFocus";
import { companyDate } from "../workDates";

/** What Home needs of a task. The tasks of the server fit, and the saved ones of the phone. */
export interface DailyTask {
  id: string;
  title: string;
  status: string;
  ownerId: string;
  reviewerId: string;
  dueDate: string;
  dueAt?: string;
  deadlineMode?: string;
}
export interface DailyWork<T extends DailyTask, E extends { status: string; createdBy: string }> {
  me: { id: string; role: string };
  company: { timezone: string };
  financeScope?: string;
  tasks: readonly T[];
  expenses: readonly E[];
}

// A projection of already authorized rows. Opening a record still goes through
// its normal detail route and the server's current permission checks.
export function dailyWork<T extends DailyTask, E extends { status: string; createdBy: string }>(
  work: DailyWork<T, E>,
  now: Date,
) {
  const { role, id } = work.me;
  const view = workspaceHomeView(role);
  const zone = work.company.timezone || "Asia/Kolkata";
  const mine: T[] = [], reviews: T[] = [], issues: T[] = [];
  const urgency = new Map<T, number>();
  for (const task of work.tasks) {
    if (task.status === "done" || task.status === "cancelled") continue;
    const review = task.status === "in_review";
    if (role !== "viewer" && review && task.reviewerId === id && task.ownerId !== id) {
      reviews.push(task);
      continue;
    }
    const own = role !== "viewer" && task.ownerId === id;
    if (!own && view !== "overview") continue;
    const reasons = workFocusReasons(task, id, zone, now);
    const overdue = reasons.includes("Deadline passed") || reasons.includes("Overdue");
    const blocked = task.status === "blocked";
    if (own && !review) {
      urgency.set(task, overdue ? 0 : blocked ? 1 : reasons.includes("Due today") ? 2 : 3);
      mine.push(task);
    } else if (!own && (blocked || overdue)) issues.push(task);
  }
  mine.sort((a, b) => urgency.get(a)! - urgency.get(b)! || byDeadline(a, b));
  reviews.sort(byDeadline);
  issues.sort(byDeadline);
  const claims = view === "finance" && work.financeScope !== "none" && work.financeScope !== "personal"
    ? work.expenses.filter(e => e.status === "submitted" && e.createdBy !== id)
    : [];
  return { mine, reviews, issues, claims, zone, view };
}

const byDeadline = (a: DailyTask, b: DailyTask) => compareTasks("deadline", a, b);

/**
 * Late work of Home (G-HOME-C03): the task that is late for the longest time first, then blocked tasks
 * that are not late. "Late" is the rule of the task list, so "See all 5" there shows the same five.
 */
export function lateWork<T extends DailyTask>(tasks: readonly T[], zone: string, now: Date) {
  const today = companyDate(now, zone);
  const late: T[] = [], blocked: T[] = [];
  for (const task of tasks) {
    if (task.status === "done" || task.status === "cancelled") continue;
    if (isTaskLate(task, today, now.getTime())) late.push(task);
    else if (task.status === "blocked") blocked.push(task);
  }
  late.sort(byDeadline);
  blocked.sort(byDeadline);
  return { late, blocked };
}
