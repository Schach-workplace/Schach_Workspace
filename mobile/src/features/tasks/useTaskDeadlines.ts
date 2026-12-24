// M4-T11.1: the deadlines of tasks for a calendar, by day of the company time zone.
import { useMemo } from "react";
import {
  agendaPath,
  defaultAgendaFilters,
  groupAgenda,
  type AgendaFilters,
  type AgendaTask,
  type AgendaView,
} from "../../deadlineAgenda";
import { useExecutionRead } from "../../execution";
import { useWorkspace } from "../shell/WorkspaceProvider";

/** The server refuses a longer time. */
export const MAX_DEADLINE_DAYS = 84;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Both days count: 1 March to 31 March is 31. NaN for a wrong date. */
export const daysInRange = (from: string, to: string) =>
  Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY_MS) + 1;

export interface Deadline {
  task: AgendaTask;
  time: string; // "16:30" in company time, "" for the whole day
}
export interface DeadlineDay {
  date: string;
  rows: Deadline[];
}

/** M9-T08.4: the server can also filter by project. */
export type DeadlineFilters = AgendaFilters & { projectId?: string };

export interface TaskDeadlinesOptions {
  from: string; // "2026-12-01". For a month: calendarMonth(date) of deadlineAgenda.ts
  to: string;
  filters?: DeadlineFilters;
}

const noFilters: DeadlineFilters = defaultAgendaFilters;

/**
 * Deadlines are shown only when the server says that the list is complete: half a list would look like free days.
 * incomplete and error are said on the page, with retry when it is not denied.
 */
export function useTaskDeadlines({ from, to, filters = noFilters }: TaskDeadlinesOptions) {
  const { work } = useWorkspace();
  const zone = work?.company.timezone || "Asia/Kolkata";
  const length = daysInRange(from, to);
  const allowed = length >= 1 && length <= MAX_DEADLINE_DAYS;
  const project = filters.projectId ? `&projectId=${encodeURIComponent(filters.projectId)}` : "";
  const read = useExecutionRead<AgendaView>(agendaPath(from, to, filters) + project, allowed);
  const complete = allowed && read.ready && read.data?.complete === true;
  const tasks = complete ? read.data?.tasks : undefined;
  const days = useMemo<DeadlineDay[]>(() => (tasks ? groupAgenda(tasks, zone) : []), [tasks, zone]);
  const byDay = useMemo(() => new Map(days.map((day) => [day.date, day.rows])), [days]);
  return {
    zone,
    /** Only days with deadlines, the first day first. */
    days,
    byDay,
    complete,
    loading: allowed && read.loading,
    /** The server has more than it can send for these days. */
    incomplete: allowed && read.ready && !complete,
    error: allowed ? (read.error ?? "") : `Choose at most ${MAX_DEADLINE_DAYS} days.`,
    denied: !!read.denied,
    retry: read.retry,
  };
}
