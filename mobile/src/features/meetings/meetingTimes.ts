// The days and times of a meeting in words: "Today, 4:30 to 5:00 pm". All of them on the clock of one time zone.
import { MEETING_JOIN_LEAD_MS, resolveWallTime, wallTimeIn } from "../../../../shared/communication/meetings";
import { dayLabel } from "../../ui/MonthGrid";
import { timeLabel } from "../../ui/TimeField";
import { shiftDate } from "../../workDates";

/** "Today", "Tomorrow", "Thu 24 Dec". The year stands there only when it is another one. */
export function dayWords(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === shiftDate(today, 1)) return "Tomorrow";
  const words = dayLabel(day);
  return day.slice(0, 4) === today.slice(0, 4) ? words.replace(/ \d{4}$/, "") : words;
}

/** "Today, 5:30 pm" */
export function momentWords(at: number, zone: string, now: number): string {
  const wall = wallTimeIn(at, zone);
  return `${dayWords(wall.slice(0, 10), wallTimeIn(now, zone).slice(0, 10))}, ${timeLabel(wall.slice(11))}`;
}

/** From when a meeting can be joined, for "You can join from …": "4:15 pm", "tomorrow, 4:15 pm", "Thu 31 Dec, 4:15 pm". */
export const joinFromWords = (startAt: string, zone: string, now: number): string =>
  momentWords(Date.parse(startAt) - MEETING_JOIN_LEAD_MS, zone, now)
    .replace(/^Today, /, "")
    .replace(/^Tomorrow/, "tomorrow");

/** "Today, 4:30 to 5:00 pm", and over midnight "Today, 11:30 pm to tomorrow, 12:30 am". */
export function spanWords(o: { startAt: string; endAt: string }, zone: string, now: number): string {
  const [start, end] = [Date.parse(o.startAt), Date.parse(o.endAt)];
  const from = momentWords(start, zone, now);
  if (wallTimeIn(start, zone).slice(0, 10) !== wallTimeIn(end, zone).slice(0, 10))
    return `${from} to ${momentWords(end, zone, now).replace(/^T(oday|omorrow)/, (word) => word.toLowerCase())}`;
  const until = timeLabel(wallTimeIn(end, zone).slice(11));
  return `${from.slice(-2) === until.slice(-2) ? from.slice(0, -3) : from} to ${until}`;
}

/**
 * What a person must know about a start that is written on the clock of another zone, or on the day when the clocks
 * change. The server uses the same rule.
 *
 * @param local "2026-12-24T16:30" on the clock of `zone`
 * @param mine the zone of the phone
 */
export function startNotes(local: string, zone: string, mine: string, now: number): string[] {
  const at = resolveWallTime(local, zone);
  if (!at) return [];
  const real = wallTimeIn(at.ms, zone);
  const asked = timeLabel(local.slice(11));
  return [
    at.resolution === "gap_shifted"
      ? `The clocks go forward on this day, so ${asked} does not exist. The meeting starts at ${timeLabel(real.slice(11))}.`
      : "",
    at.resolution === "fold_first"
      ? `The clocks go back on this day, so ${asked} comes twice. The meeting starts the first time.`
      : "",
    wallTimeIn(at.ms, mine) === real ? "" : `Your time: ${momentWords(at.ms, mine, now)}`,
  ].filter(Boolean);
}

/** "45 minutes", "1 hour", "1 hour 30 minutes" */
export function lengthWords(minutes: number): string {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [
    hours ? `${hours} ${hours === 1 ? "hour" : "hours"}` : "",
    rest || !hours ? `${rest} minutes` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
