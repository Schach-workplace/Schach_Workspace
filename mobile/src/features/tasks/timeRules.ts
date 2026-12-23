// M4-T06.3: the rules of a time entry. No look and no request, so the old page can use them too.
import { taskEffort } from "../../../../shared/taskValidation";
import { shiftDate } from "../../workDates";
import type { WorkTask } from "../shell/workspaceTypes";

export const HOURS_HELP = "More than 0, up to 24.";
export const NOTE_LIMIT = 4000;

export type DayChoice = "today" | "yesterday" | "pick";
export interface TimeDraft {
  hours: string;
  day: DayChoice;
  picked: string; // "2026-12-21", only with "pick"
  note: string;
}
export interface TimeEntryBody {
  hours: number;
  date: string;
  note: string;
}
export type TimeProblems = Partial<Record<"hours" | "day" | "note", string>>;

export const emptyTime: TimeDraft = { hours: "", day: "today", picked: "", note: "" };

export const hoursText = (hours: number) => `${hours} ${hours === 1 ? "hour" : "hours"}`;

/** What the server gets, or what is wrong. today: the day of the company now. */
export function timeEntry(
  { hours, day, picked, note }: TimeDraft,
  today: string,
): { body: TimeEntryBody } | { problems: TimeProblems } {
  const value = taskEffort(hours);
  const date = day === "today" ? today : day === "yesterday" ? shiftDate(today, -1) : picked;
  const words = note.trim();
  const problems: TimeProblems = {
    ...(Number.isFinite(value) && value > 0 && value <= 24 ? {} : { hours: HOURS_HELP }),
    ...(!date ? { day: "Pick a date." } : date > today ? { day: "Pick today or a day before." } : {}),
    // The server counts bytes
    ...(new TextEncoder().encode(words).length > NOTE_LIMIT ? { note: "Make the note shorter." } : {}),
  };
  return Object.keys(problems).length ? { problems } : { body: { hours: value, date, note: words } };
}

/** Is this entry in the task, and was it not there before? */
export const hasEntry = (
  task: Pick<WorkTask, "timeEntries">,
  body: TimeEntryBody,
  me: string | undefined,
  known: ReadonlySet<string>,
) =>
  !!task.timeEntries?.some(
    (one) =>
      !known.has(one.id) &&
      one.userId === me &&
      one.hours === body.hours &&
      one.date === body.date &&
      one.note === body.note.trim(),
  );
