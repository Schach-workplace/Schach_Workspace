// M11-T20.2: how far a project is, and what is wrong in it, in words. Pure: the numbers of the server, or, when it
// does not send them, counted from the tasks that this person may see.
import { isTaskLate } from "../../../../shared/taskFilters";
import { companyDate } from "../../workDates";

export interface ProjectCounts {
  total: number;
  accepted: number;
  late: number;
  blocked: number;
}
export interface ProgressProject {
  id: string;
  status?: string;
  dueDate?: string;
  summary?: ProjectCounts;
}
export interface ProgressTask {
  projectId?: string;
  status: string;
  dueDate: string;
  dueAt?: string;
  deadlineMode?: string;
}
export interface ProjectProgress {
  /** Accepted tasks of all tasks, as the server counts them. null: no tasks, so no bar. */
  percent: number | null;
  words: string;
  /** Something is late or blocked: the words are red. */
  trouble: boolean;
}

/** Whole percent of accepted tasks. null: no tasks. 100 only when really everything is accepted. */
export const percentDone = (total: number, accepted: number): number | null =>
  !total ? null : accepted === total ? 100 : Math.min(99, Math.round((accepted / total) * 100));

/**
 * @param tasks null: not every task is on this phone. Then a project without the numbers of the server says nothing,
 * because a number would be wrong.
 */
export function progressByProject(
  projects: readonly ProgressProject[],
  tasks: readonly ProgressTask[] | null,
  zone: string,
  now: Date,
): Map<string, ProjectProgress> {
  const result = new Map<string, ProjectProgress>();
  const today = companyDate(now, zone);
  const counts = new Map<string, ProjectCounts>(
    projects.map(({ id }) => [id, { total: 0, accepted: 0, late: 0, blocked: 0 }]),
  );
  for (const task of tasks ?? []) {
    const count = counts.get(task.projectId ?? "");
    if (!count) continue;
    count.total++;
    if (task.status === "done") count.accepted++;
    else if (task.status !== "cancelled") {
      if (task.status === "blocked") count.blocked++;
      if (isTaskLate(task, today, now.getTime())) count.late++;
    }
  }
  for (const project of projects) {
    const count = project.summary ?? (tasks ? counts.get(project.id) : undefined);
    if (count) result.set(project.id, progressOf(project, count, today));
  }
  return result;
}

function progressOf(
  { status, dueDate }: ProgressProject,
  { total, accepted, late, blocked }: ProjectCounts,
  today: string,
): ProjectProgress {
  const percent = percentDone(total, accepted);
  const start = percent === null ? "No tasks yet" : `${percent}% done`;
  // Nobody has to do anything in a project that is over
  if (status === "completed" || status === "archived") return { percent, words: start, trouble: false };
  const troubles = [
    late ? `${late} late ${late === 1 ? "task" : "tasks"}` : "",
    blocked ? `${blocked} blocked ${blocked === 1 ? "task" : "tasks"}` : "",
    dueDate && dueDate < today ? "Past its end date" : "",
  ].filter(Boolean);
  if (troubles.length) return { percent, words: [start, ...troubles].join(", "), trouble: true };
  return { percent, words: percent === null ? start : `${start}, On time`, trouble: false };
}
