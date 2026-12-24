// M6-T02.1: every number of the page KPIs, and where it comes from. Pure.
// From the report summary of the server, for this month: finished on time, and the work due this month.
// From the tasks on the phone, for today: open, late, to review and blocked (G-KPI-B03, G-KPI-D02).
import type { MeasuredGoal } from "../../../../shared/goals/types";
import { compareTasks, isTaskLate } from "../../../../shared/taskFilters";
import { companyDate } from "../../workDates";
import { hasResult, noResultText, noWayText, percentOfWay, percentText, valueText } from "../goals/goalMath";
import { isFinished } from "../tasks/taskGroups";

/** What the page needs of GET /reports/tasks/summary. */
export type KpiSummary = {
  accepted: number; // finished this month, whenever it was due
  originals: number; // of these: they had a first deadline
  ontime: number; // of these: finished before the first deadline, also when it was moved later (D-KPI-01)
  cohort: number; // due this month
  done: number; // of the work due this month
  overdue: number;
  blocked: number;
};

const count = (number: number, one: string, many: string) => `${number} ${number === 1 ? one : many}`;
export const taskWords = (number: number) => count(number, "task", "tasks");

/** The pieces under the big number: one is ten percent. */
export const ALL_PIECES = 10;

export type OnTime = {
  percent: string; // "80%"
  words: string; // "8 of 10 accepted tasks"
  pieces: number; // 0 to 10
};

/** null: nothing with a deadline was finished yet. That is not 0%. */
export function finishedOnTime({ originals, ontime }: Pick<KpiSummary, "originals" | "ontime">): OnTime | null {
  if (originals <= 0) return null;
  const share = ontime / originals;
  // Only all is full, and one task on time is always to be seen
  const pieces =
    ontime >= originals
      ? ALL_PIECES
      : Math.min(ALL_PIECES - 1, Math.max(ontime ? 1 : 0, Math.round(share * ALL_PIECES)));
  return {
    percent: percentText(share * 100),
    words: `${ontime} of ${count(originals, "accepted task", "accepted tasks")}`,
    pieces,
  };
}

export const noFinishedWords = ({ accepted }: Pick<KpiSummary, "accepted">) =>
  accepted ? "No finished work with a deadline yet" : "No finished work yet";

export type DueWork = { total: number; accepted: number; late: number; blocked: number };
/** The work due this month. A task can be both late and blocked, so the parts do not add up to the total. */
export const workDue = ({ cohort, done, overdue, blocked }: KpiSummary): DueWork => ({
  total: cohort,
  accepted: done,
  late: overdue,
  blocked,
});

export type KpiGroup = "open" | "late" | "review" | "blocked";
export const KPI_GROUPS: readonly KpiGroup[] = ["open", "late", "review", "blocked"];
export const GROUP_TITLE: Record<KpiGroup, string> = {
  open: "Open tasks",
  late: "Late tasks",
  review: "To review",
  blocked: "Blocked",
};

type KpiTask = {
  title: string;
  status: string;
  ownerId: string;
  projectId?: string;
  dueDate: string;
  dueAt?: string;
  deadlineMode?: string;
};

/** The tasks behind the four tiles, the next deadline first. The number on a tile is the length of its list. */
export function kpiTasks<T extends KpiTask>(tasks: readonly T[], now: Date, zone: string): Record<KpiGroup, T[]> {
  const today = companyDate(now, zone);
  const open = tasks.filter((task) => !isFinished(task)).sort((a, b) => compareTasks("deadline", a, b));
  return {
    open,
    late: open.filter((task) => isTaskLate(task, today, now.getTime())),
    review: open.filter(({ status }) => status === "in_review"),
    blocked: open.filter(({ status }) => status === "blocked"),
  };
}

/** The second line of each tile. "" when there is nothing to say. */
export function tileDetails(
  groups: Record<KpiGroup, readonly KpiTask[]>,
  projects: readonly { id: string; status?: string }[],
): Record<KpiGroup, string> {
  const { open, late, review, blocked } = groups;
  const used = new Set(open.map(({ projectId }) => projectId));
  const active = projects.filter(({ id, status }) => status === "active" && used.has(id)).length;
  const owners = new Set(late.map(({ ownerId }) => ownerId)).size;
  return {
    open: active ? `In ${count(active, "active project", "active projects")}` : "",
    late: late.length ? `${count(owners, "owner", "owners")} to help` : "Nothing is late",
    review: review.length ? "Ready for a decision" : "Nothing waits",
    blocked: blocked.length ? (blocked.length === 1 ? "Needs support" : "Need support") : "Nothing is blocked",
  };
}

export type GoalWords = {
  value: string; // "4.8%". "" without a result: the start is no result
  start: string;
  target: string;
  percent: number | null; // null: no bar
  way: string; // "64% of the way", or why there is no bar
};
export function goalWords(goal: MeasuredGoal): GoalWords {
  const ends = {
    start: `Started at ${valueText(goal.baseline, goal.unit)}`,
    target: `Target ${valueText(goal.target, goal.unit)}`,
  };
  if (!hasResult(goal)) return { ...ends, value: "", percent: null, way: noResultText };
  const percent = percentOfWay(goal);
  return {
    ...ends,
    value: valueText(goal.current, goal.unit),
    percent,
    way: percent === null ? noWayText : `${percentText(percent)} of the way`,
  };
}
