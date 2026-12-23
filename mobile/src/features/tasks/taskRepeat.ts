// M4-T02.1: repeating tasks. The server makes the next task when this one is done
// (backend/platform/automations.go), and only for a deadline without a time (deadlines.go).
import { shiftDate } from "../../workDates";

export const repeat = [
  { id: "none", label: "Does not repeat" },
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
];

export const REPEAT_NEEDS_ALL_DAY = "A repeating task needs an all day deadline.";

/** The server refuses a repetition together with a specific time. */
export const canRepeat = (deadlineMode: string, recurrence: string) =>
  recurrence === "none" || deadlineMode !== "timed";

/** The deadline of the next task; "" when there is none. */
export function nextRepeatDate(date: string, recurrence: string): string {
  if (!date || recurrence === "none") return "";
  if (recurrence === "daily" || recurrence === "weekly")
    return shiftDate(date, recurrence === "daily" ? 1 : 7);
  const next = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(next.getTime()) || recurrence !== "monthly") return "";
  const day = next.getUTCDate();
  next.setUTCMonth(next.getUTCMonth() + 1, 1);
  const last = new Date(next);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  next.setUTCDate(Math.min(day, last.getUTCDate()));
  return next.toISOString().slice(0, 10);
}
