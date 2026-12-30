// M4-T04.1: which tasks a list shows, in which group, and the words for their dates.
// Pure: the hook useTaskList gives the data and the time. "Late" and "today" follow the company time zone.
import {
  compareTasks,
  emptyTaskFilters,
  filterTaskList,
  isTaskLate,
  type TaskListFilters,
  type TaskSort,
} from "../../../../shared/taskFilters";
import { assignmentDateGroups, type TaskAssignment } from "../../../../shared/taskAssignment";
import { ownsScope, type CollaborationData } from "../../taskCollaboration";
import { companyDate, deadlineLocalTime, formatWorkDate, shiftDate } from "../../workDates";
import type { SavedTask } from "../shell/savedData";

export type TaskView = "mine" | "all" | "review";
export const TASK_VIEWS: readonly TaskView[] = ["mine", "all", "review"];

/** What the list needs of a task. The tasks of the server fit, and saved ones after listTask(). */
export interface ListTask {
  id: string;
  title: string;
  status: string;
  ownerId: string;
  reviewerId: string;
  assignment?: TaskAssignment;
  dueDate: string;
  dueAt?: string;
  deadlineMode?: string;
  code?: string;
  description?: string;
  tags?: string[];
  departmentId?: string;
  projectId?: string;
  priority?: string;
  createdAt?: string;
}
/** A saved task can miss what the server did not send. */
export const listTask = (task: SavedTask): ListTask => ({
  ...task,
  ownerId: task.ownerId ?? "",
  reviewerId: task.reviewerId ?? "",
  dueDate: task.dueDate ?? "",
});

/** The filters of the website and "My team", which only the phone has. */
export type ListFilters = TaskListFilters & { team: boolean };
export const noFilters: ListFilters = { ...emptyTaskFilters, team: false };

export interface TaskGroup {
  id: "late" | "week" | "later" | "noDate" | "sorted" | `assignment:${string}`;
  title: string;
  tasks: ListTask[];
}
export interface TaskList {
  /** Open tasks of each view with the filters that are set: the numbers on the switch. */
  counts: Record<TaskView, number>;
  /** Tasks in the main groups of the chosen view. Empty groups are left out. */
  groups: TaskGroup[];
  /** Done and cancelled tasks kept in their own section in the default view. */
  finished: ListTask[];
}

const SORTED_TITLE: Record<Exclude<TaskSort, "deadline">, string> = {
  priority: "By priority",
  newest: "Newest first",
  title: "By title",
};

export const isFinished = (task: { status: string }) => task.status === "done" || task.status === "cancelled";

// Dates like 2026-12-26 sort as plain text. localeCompare gives the same order, but it is slow on phones,
// and this is the order that the list has most of the time.
const byDeadline = (a: ListTask, b: ListTask) => {
  const first = a.dueDate || "9999";
  const second = b.dueDate || "9999";
  return first < second ? -1 : first > second ? 1 : 0;
};

export function buildTaskList({
  tasks,
  view,
  filters,
  team,
  sort,
  groupByAssignmentDate = false,
  me,
  zone,
  now,
}: {
  tasks: readonly ListTask[];
  view: TaskView;
  filters: ListFilters;
  team: ReadonlySet<string>;
  sort: TaskSort;
  groupByAssignmentDate?: boolean;
  me: { id: string; role: string };
  zone: string;
  now: Date;
}): TaskList {
  const today = companyDate(now, zone);
  const lastDay = shiftDate(today, 7);
  const at = now.getTime();
  const inView: Record<TaskView, (task: ListTask) => boolean> = {
    all: () => true,
    mine: (task) => task.ownerId === me.id || task.reviewerId === me.id,
    // Only what waits for this person: nobody may review own work, a viewer reviews nothing (G-TASK-D05)
    review: (task) =>
      task.status === "in_review" && task.reviewerId === me.id && task.ownerId !== me.id && me.role !== "viewer",
  };

  const counts: Record<TaskView, number> = { mine: 0, all: 0, review: 0 };
  const open: ListTask[] = [];
  const finished: ListTask[] = [];
  for (const task of filterTaskList([...tasks], filters, today, at)) {
    if (filters.team && !team.has(task.ownerId)) continue;
    const closed = isFinished(task);
    for (const one of TASK_VIEWS) if (!closed && inView[one](task)) counts[one]++;
    if (inView[view](task)) (closed ? finished : open).push(task);
  }

  const compare = sort === "deadline" ? byDeadline : (a: ListTask, b: ListTask) => compareTasks(sort, a, b);
  if (view === "mine" && groupByAssignmentDate) {
    const yesterday = shiftDate(today, -1);
    const groups = assignmentDateGroups(
      [...open, ...finished].sort(compare),
      (instant) => companyDate(instant, zone),
    ).map(([date, tasks]): TaskGroup => ({
      id: `assignment:${date}`,
      title: !date ? "Assignment date not recorded"
        : date === today ? "Today"
        : date === yesterday ? "Yesterday"
        : formatWorkDate(date),
      tasks,
    }));
    return { counts, groups, finished: [] };
  }
  open.sort(compare);
  finished.sort(compare);
  if (sort !== "deadline")
    return { counts, finished, groups: open.length ? [{ id: "sorted", title: SORTED_TITLE[sort], tasks: open }] : [] };

  const groups: TaskGroup[] = [
    { id: "late", title: "Late", tasks: [] },
    { id: "week", title: "Next 7 days", tasks: [] },
    { id: "later", title: "Later", tasks: [] },
    { id: "noDate", title: "No date", tasks: [] },
  ];
  const [late, week, later, noDate] = groups;
  for (const task of open) {
    const group = isTaskLate(task, today, at) ? late : !task.dueDate ? noDate : task.dueDate <= lastDay ? week : later;
    group.tasks.push(task);
  }
  return { counts, finished, groups: groups.filter((group) => group.tasks.length) };
}

const LEADERS = ["founder", "ceo", "admin"];

/**
 * The people behind "My team" (G-TASK-D11): the own department of a head, for a manager and a leader
 * the people who report to them. Empty: this person has no team.
 */
export function teamOf(data: CollaborationData): Set<string> {
  const { me, people } = data;
  if (me.role !== "head" && me.role !== "manager" && !LEADERS.includes(me.role)) return new Set();
  // A leader may work with everybody. Their team is still only who reports to them, as for a manager.
  const scope = me.role === "head" ? data : { me: { ...me, role: "manager" }, people };
  return new Set(people.filter(({ id }) => id !== me.id && ownsScope(scope, id)).map(({ id }) => id));
}

const DAY_MS = 86_400_000;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Today", "Tomorrow", "Sat 26 Dec", in another year "Sat 26 Dec 2027". */
function dayWords(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === shiftDate(today, 1)) return "Tomorrow";
  const date = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return day;
  const year = day.slice(0, 4) === today.slice(0, 4) ? "" : ` ${day.slice(0, 4)}`;
  return `${DAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}${year}`;
}
/** "4:30 pm" */
function clockWords(instant: string, zone: string): string {
  const [hour, minute] = deadlineLocalTime(instant, zone).split(":");
  return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "am" : "pm"}`;
}

/** The date in a row, in company time: "3 days late", "Sat 26 Dec", "Today, 4:30 pm", "No date". */
export function dueWords(task: ListTask, zone: string, now: Date): { text: string; late: boolean } {
  if (!task.dueDate) return { text: "No date", late: false };
  const today = companyDate(now, zone);
  const instant = task.deadlineMode === "timed" && Number.isFinite(Date.parse(task.dueAt ?? "")) ? task.dueAt! : "";
  const day = instant ? companyDate(new Date(instant), zone) : task.dueDate;
  if (!isFinished(task) && isTaskLate(task, today, now.getTime())) {
    const days = Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS);
    // Late on the same day is possible only with a time
    const text = days > 1 ? `${days} days late` : days === 1 ? "1 day late" : `Late since ${clockWords(instant, zone)}`;
    return { text, late: true };
  }
  return { text: dayWords(day, today) + (instant ? `, ${clockWords(instant, zone)}` : ""), late: false };
}
