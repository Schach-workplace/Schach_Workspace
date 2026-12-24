// M11-T32.1: what is typed on the page Move dates, and what the server gets of it. The same rules as in
// ExecutionControls.tsx (NativeSchedule). Pure.
import type { ScheduleChange } from "../../../../shared/business/types";
import { shiftDate } from "../../workDates";
import { deadlineValue, readDeadline, type DeadlineRead, type DeadlineValue } from "../milestones/deadline";
import type { WorkData, WorkTask } from "../shell/workspaceTypes";
import { isClosed, taskRights } from "../tasks/taskRights";

export const MOST_TASKS = 100;
export const MOST_SHIFT = 366;
export const REASON_MOST = 4000;

export type MoveWay = "days" | "dates";
export type TaskEdit = { startDate?: string; deadline?: DeadlineValue; reason?: string };
export type MoveDraft = {
  chosen: string[];
  way: MoveWay;
  later: boolean;
  days: string;
  edits: Record<string, TaskEdit>;
};

export const emptyMove = (chosen: string[] = []): MoveDraft => ({ chosen, way: "days", later: true, days: "1", edits: {} });

/** "3" later is 3, earlier is -3. null: not a whole number from 1 to 366. */
export function shiftOf({ days, later }: Pick<MoveDraft, "days" | "later">): number | null {
  const count = /^\d+$/.test(days.trim()) ? Number(days) : 0;
  if (count < 1 || count > MOST_SHIFT) return null;
  return later ? count : -count;
}

/** Why a task has no tick. "": it can be moved. */
export function cannotMove(work: WorkData, task: WorkTask): string {
  if (isClosed(task.status)) return task.status === "done" ? "Done" : "Cancelled";
  return taskRights(work, task).edit ? "" : "You cannot change this task";
}

export type MoveRow = {
  task: WorkTask;
  /** The dates are chosen by hand: always in "Choose each date", and for a task with a time or without a date. */
  byHand: boolean;
  mayStart: boolean;
  startDate: string;
  deadline: DeadlineValue;
  read: DeadlineRead;
  reason: string;
  /** What goes to the server. null: something is missing. */
  change: ScheduleChange | null;
  problems: { start?: string; date?: string; reason?: string };
};

export function moveRow(work: WorkData, task: WorkTask, draft: MoveDraft): MoveRow {
  const zone = work.company.timezone || "Asia/Kolkata";
  const edit = draft.edits[task.id] ?? {};
  const mayStart = taskRights(work, task).definition;
  const byHand = draft.way === "dates" || task.deadlineMode === "timed" || !task.dueDate;
  const shift = shiftOf(draft);
  const saved = deadlineValue(
    { ...task, deadlineMode: task.deadlineMode === "timed" ? "timed" : "all_day" },
    zone,
  );

  let startDate = task.startDate ?? "";
  let deadline = saved;
  if (byHand) {
    if (mayStart) startDate = edit.startDate ?? startDate;
    deadline = edit.deadline ?? saved;
  } else if (shift !== null) {
    if (mayStart && startDate) startDate = shiftDate(startDate, shift);
    deadline = { ...saved, dueDate: shiftDate(saved.dueDate, shift) };
  }
  const read = readDeadline(deadline);
  const reason = edit.reason ?? "";
  const problems: MoveRow["problems"] = {};
  if (read.problem) problems.date = read.problem.text;
  else if (startDate && startDate > deadline.dueDate)
    problems.start = mayStart
      ? "The start is after the deadline."
      : "The deadline is before the start, and you cannot change the start.";
  if (!reason.trim()) problems.reason = "Write why the dates change.";
  return {
    task,
    byHand,
    mayStart,
    startDate,
    deadline,
    read,
    reason,
    change:
      read.deadline && !problems.start && !problems.reason && (byHand || shift !== null)
        ? { taskId: task.id, version: task.version, startDate, ...read.deadline, reason: reason.trim() }
        : null,
    problems,
  };
}
