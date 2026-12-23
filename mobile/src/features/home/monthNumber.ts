// M3-T01.1 (D-HOME-02): the big number of Home. It is counted on the phone from the tasks that are there
// already, with the rule of the KPI page (summarizeReport in backend/platform/report_reads.go: "cohort" and
// "done"). So both pages show the same number, and Home asks the server for nothing more.
import { companyDate } from "../../workDates";

/** Every picture of Home has this many pieces. */
export const ALL_PIECES = 18;

/** How many pieces are fixed, and if an orange one comes next. */
export type Pieces = { fixed: number; next: boolean };

export type MonthNumber = {
  done: number;
  total: number;
  /** "1 to 23 December" */
  period: string;
};

type CountedTask = { status: string; dueDate?: string };

const dayNumber = (date: string) => Number(date.slice(8));

/** "24 December" of a date like 2026-12-24. */
export function dayAndMonth(date: string): string {
  const month = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(new Date(date + "T12:00:00Z"));
  return `${dayNumber(date)} ${month}`;
}

/** The month of the company, not of the phone: from its first day until its last day. */
export function monthOf(now: Date, zone: string): { today: string; first: string; last: string } {
  const today = companyDate(now, zone);
  const [year, month] = today.split("-").map(Number);
  // Day 0 of the next month is the last day of this one
  const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return { today, first: today.slice(0, 8) + "01", last };
}

/** Tasks that are due this month, without cancelled ones, and how many of them are done. */
export function monthNumber(tasks: readonly CountedTask[], now: Date, zone: string): MonthNumber {
  const { first, last } = monthOf(now, zone);
  const due = tasks.filter(
    ({ dueDate, status }) => !!dueDate && dueDate >= first && dueDate <= last && status !== "cancelled",
  );
  return {
    done: due.filter(({ status }) => status === "done").length,
    total: due.length,
    period: monthPeriod(now, zone),
  };
}

export function monthPeriod(now: Date, zone: string): string {
  const { today, first } = monthOf(now, zone);
  return today === first ? dayAndMonth(today) : `1 to ${dayAndMonth(today)}`;
}

/** The share of finished tasks as pieces of the building. No tasks: a building without panels. */
export function piecesOf(number: Pick<MonthNumber, "done" | "total"> | null): Pieces {
  if (!number?.total) return { fixed: 0, next: false };
  const { done, total } = number;
  if (done >= total) return { fixed: ALL_PIECES, next: false };
  // Only all done is a full building, and one finished task is always to be seen
  const fixed = Math.min(ALL_PIECES - 1, Math.max(done ? 1 : 0, Math.round((done / total) * ALL_PIECES)));
  return { fixed, next: true };
}
