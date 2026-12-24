// M11-T22.2, M11-T24.1: days and times in words. A day is a plain date ("2026-12-28") of the company time zone.
import { wallTimeIn } from "../../../../shared/communication/meetings";
import { shiftDate } from "../../workDates";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
// Noon in UTC keeps the same day everywhere
const noon = (day: string) => new Date(`${day}T12:00:00Z`);

/** "18 December", in the next seven days "Monday 28 December", in another year "18 December 2027". */
export function longDay(day: string, today: string): string {
  const date = noon(day);
  if (Number.isNaN(date.getTime())) return day; // show what came, never stop the page
  const soon = day >= today && day <= shiftDate(today, 7);
  return [
    soon ? DAYS[date.getUTCDay()] : "",
    date.getUTCDate(),
    MONTHS[date.getUTCMonth()],
    day.slice(0, 4) === today.slice(0, 4) ? "" : day.slice(0, 4),
  ].filter(Boolean).join(" ");
}

/** "Today, Wednesday 23", "Thursday 24" */
export function dayTitle(day: string, today: string): string {
  const date = noon(day);
  return `${day === today ? "Today, " : ""}${DAYS[date.getUTCDay()]} ${date.getUTCDate()}`;
}

function clock(ms: number, zone: string) {
  const [hour, minute] = wallTimeIn(ms, zone).slice(11).split(":");
  return { time: `${Number(hour) % 12 || 12}:${minute}`, half: Number(hour) < 12 ? "am" : "pm" };
}

/** "4:30 pm" */
export function clockWords(ms: number, zone: string): string {
  const { time, half } = clock(ms, zone);
  return `${time} ${half}`;
}

/** "4:30 to 5:00 pm", "11:30 am to 12:15 pm" */
export function fromToWords(start: number, end: number, zone: string): string {
  const from = clock(start, zone);
  const to = clock(end, zone);
  return `${from.time}${from.half === to.half ? "" : ` ${from.half}`} to ${to.time} ${to.half}`;
}
