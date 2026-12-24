// M11-T24.1: tasks, milestones and meetings of the next seven days, by day of the company time zone.
import { useMemo } from "react";
import { occurrenceDays, occurrenceStatus, type MeetingOccurrence } from "../../../../shared/communication/meetings";
import { isTaskLate } from "../../../../shared/taskFilters";
import { agendaDate, agendaPath, type AgendaTask, type AgendaView } from "../../deadlineAgenda";
import { useExecutionRead, type MilestoneView } from "../../execution";
import { companyDate, shiftDate } from "../../workDates";
import { useMeetingCalendar } from "../meetings/useMeetingCalendar";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { clockWords, fromToWords } from "./planWords";
import { useKept } from "./useProject";

export type WeekMilestone = Pick<
  MilestoneView,
  "id" | "projectId" | "title" | "state" | "dueDate" | "deadlineMode" | "dueAt"
> & { projectName: string };
/** An older server does not send milestones. */
type WeekAnswer = AgendaView & { milestones?: WeekMilestone[] };

type RowBase = {
  key: string;
  title: string;
  time: string; // "4:30 to 5:00 pm", "" for the whole day
  at: number; // for the order: when it starts. Infinity for the whole day
};
export type WeekRow = RowBase &
  (
    | { kind: "meeting"; meetingId: string; occurrenceId: string; recurring: boolean }
    | { kind: "milestone"; id: string; projectId: string; accepted: boolean; late: boolean }
    | { kind: "task"; id: string; ownerId: string; blocked: boolean; late: boolean }
  );
export interface WeekDay {
  date: string; // "2026-12-24"
  rows: WeekRow[];
}
export interface WeekSources {
  tasks?: readonly AgendaTask[];
  milestones?: readonly WeekMilestone[];
  meetings?: readonly MeetingOccurrence[];
}

const DAYS = 7;
const ORDER: Record<WeekRow["kind"], number> = { meeting: 0, milestone: 1, task: 2 };

/** Always seven days, today first. A day without anything has no rows. */
export function buildWeek({ tasks = [], milestones = [], meetings = [] }: WeekSources, zone: string, now: Date): WeekDay[] {
  const today = companyDate(now, zone);
  const nowMs = now.getTime();
  const days: WeekDay[] = Array.from({ length: DAYS }, (_, at) => ({ date: shiftDate(today, at), rows: [] }));
  const byDate = new Map(days.map((day) => [day.date, day.rows]));

  for (const one of meetings) {
    if (occurrenceStatus(one, nowMs) !== "scheduled" || one.response === "declined") continue;
    const start = Date.parse(one.startAt);
    const end = Date.parse(one.endAt);
    // Only the two moments: the server also sends the days in the time zone of the phone
    const dates = occurrenceDays({ startAt: one.startAt, endAt: one.endAt }, zone);
    dates.forEach((date, at) => {
      const time =
        dates.length === 1
          ? fromToWords(start, end, zone)
          : at === 0
            ? `From ${clockWords(start, zone)}`
            : at === dates.length - 1
              ? `Until ${clockWords(end, zone)}`
              : "";
      byDate.get(date)?.push({
        kind: "meeting",
        key: `meeting:${one.id}:${date}`,
        title: one.title?.trim() || "Meeting",
        time,
        at: at === 0 ? start : -Infinity, // it runs since the day before
        meetingId: one.meetingId,
        occurrenceId: one.id,
        recurring: !!one.recurring,
      });
    });
  }

  /** The hour of a deadline. Without one it is for the whole day. */
  const hour = ({ deadlineMode, dueAt }: { deadlineMode: string; dueAt: string }) => {
    const at = deadlineMode === "timed" ? Date.parse(dueAt) : NaN;
    return Number.isFinite(at) ? { time: clockWords(at, zone), at } : { time: "", at: Infinity };
  };
  for (const one of milestones) {
    const accepted = one.state === "accepted";
    byDate.get(agendaDate({ ...one, status: one.state, ownerId: "" }, zone))?.push({
      kind: "milestone",
      key: `milestone:${one.id}`,
      title: [one.title, one.projectName].filter(Boolean).join(", "),
      ...hour(one),
      id: one.id,
      projectId: one.projectId,
      accepted,
      late: !accepted && isTaskLate(one, today, nowMs),
    });
  }
  for (const one of tasks) {
    byDate.get(agendaDate(one, zone))?.push({
      kind: "task",
      key: `task:${one.id}`,
      title: one.title,
      ...hour(one),
      id: one.id,
      ownerId: one.ownerId,
      blocked: one.status === "blocked",
      late: isTaskLate(one, today, nowMs),
    });
  }
  // By time. What is for the whole day comes after that
  for (const { rows } of days)
    rows.sort((a, b) => (a.at === b.at ? ORDER[a.kind] - ORDER[b.kind] || a.title.localeCompare(b.title) : a.at - b.at));
  return days;
}

/** @param now the time of useClock: at midnight of the company the week moves on by itself. */
export function usePlanningWeek(now: Date) {
  const w = useWorkspace();
  const live = w.foreground ? w.work : null;
  const zone = w.work?.company.timezone || "Asia/Kolkata";
  const today = companyDate(now, zone);
  const last = shiftDate(today, DAYS - 1);

  const read = useExecutionRead<WeekAnswer>(`${agendaPath(today, last)}&milestones=true`);
  const scope = live ? [w.company, w.session?.user.id, w.policyEpoch, live.readBasis, today].join(":") : "";
  // Half a list would look like free days
  const complete = read.ready && read.data?.complete === true;
  const agenda = useKept(scope, complete ? read.data : undefined, !!read.denied);

  // The phone can be in another time zone, so one more day on each side
  const calendar = useMeetingCalendar({
    company: w.company,
    from: shiftDate(today, -1),
    to: shiftDate(last, 1),
    fallbackZone: zone,
  });
  const meetings = calendar.calendar;

  const tasks = agenda?.tasks;
  const milestones = agenda?.milestones;
  const occurrences = meetings?.occurrences;
  const days = useMemo(
    () => buildWeek({ tasks, milestones, meetings: occurrences }, zone, now),
    [tasks, milestones, occurrences, zone, now],
  );
  return {
    today,
    days,
    tasks: {
      loaded: !!agenda,
      /** Failed, or more than the server can send. */
      failed: !!read.error || (read.ready && !complete),
      retry: read.retry,
    },
    meetings: {
      loaded: !!meetings,
      failed: !!calendar.error || meetings?.complete === false,
      retry: () => void calendar.retry(),
      reload: () => calendar.load(true),
    },
  };
}
