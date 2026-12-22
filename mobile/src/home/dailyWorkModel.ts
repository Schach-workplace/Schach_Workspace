import { compareTasks } from "../../../shared/taskFilters";
import { workspaceHomeView } from "../../../shared/workspaceNavigation";
import type { WorkData, WorkTask } from "../Workspace";
import { workFocusReasons } from "../workFocus";

// A projection of already authorized rows. Opening a record still goes through
// its normal detail route and the server's current permission checks.
export function dailyWork(work: WorkData, now: Date) {
  const { role, id } = work.me;
  const view = workspaceHomeView(role);
  const zone = work.company.timezone || "Asia/Kolkata";
  const mine: WorkTask[] = [], reviews: WorkTask[] = [], issues: WorkTask[] = [];
  const urgency = new Map<WorkTask, number>();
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
  const byDeadline = (a: WorkTask, b: WorkTask) => compareTasks("deadline", a, b);
  mine.sort((a, b) => urgency.get(a)! - urgency.get(b)! || byDeadline(a, b));
  reviews.sort(byDeadline);
  issues.sort(byDeadline);
  const claims = view === "finance" && work.financeScope !== "none" && work.financeScope !== "personal"
    ? work.expenses.filter(e => e.status === "submitted" && e.createdBy !== id)
    : [];
  return { mine, reviews, issues, claims, zone, view };
}
