// M6-T05.1 (G-KPI-B02): the calendar weeks of a report, and the words for a time. Days are plain dates
// ("2026-12-23") that already belong to the company time zone.
import { shiftDate } from "../../workDates";

export type Period = { from: string; to: string };

/** A month has at most 6 calendar weeks, and each week is one request. */
export const MOST_WEEKS = 6;

/** Monday to Sunday, cut at both ends of the time. null: too long, then the parts of the server are shown. */
export function weeksOf({ from, to }: Period): Period[] | null {
  const weeks: Period[] = [];
  for (let start = from; start <= to; ) {
    if (weeks.length === MOST_WEEKS) return null;
    const weekday = new Date(`${start}T12:00:00Z`).getUTCDay();
    const sunday = shiftDate(start, (7 - weekday) % 7);
    const end = sunday < to ? sunday : to;
    weeks.push({ from: start, to: end });
    start = shiftDate(end, 1);
  }
  return weeks;
}

/** One request for each week. The app adds nothing up, so a number is always one of the server. */
export const readWeeks = (weeks: readonly Period[], read: (week: Period) => Promise<number>): Promise<number[]> =>
  Promise.all(weeks.map(read));

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "1 to 23 December 2026", "28 November to 4 December 2026". Short, beside a bar: "28 Nov to 4 Dec". */
export function periodWords(
  { from, to }: Period,
  { short = false, year = !short }: { short?: boolean; year?: boolean } = {},
): string {
  const dayAndMonth = (day: string) => {
    const month = MONTHS[Number(day.slice(5, 7)) - 1] ?? "";
    return `${Number(day.slice(8, 10))} ${short ? month.slice(0, 3) : month}`;
  };
  const end = dayAndMonth(to) + (year ? ` ${to.slice(0, 4)}` : "");
  if (from === to) return end;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8, 10))} to ${end}`;
  const otherYear = year && from.slice(0, 4) !== to.slice(0, 4);
  return `${dayAndMonth(from)}${otherYear ? ` ${from.slice(0, 4)}` : ""} to ${end}`;
}
