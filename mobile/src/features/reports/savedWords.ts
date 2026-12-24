// M6-T08.1: the words of a saved report. No code names and no IDs reach the page.
import type { ReportSchedule, SavedConfiguration } from "../../../../shared/reports/types";
import { notAvailableText } from "../shell/accessRule";
import { copyErrorText, momentWords } from "./copyWords";
import { periodWords } from "./reportWeeks";

type PeriodRule = SavedConfiguration["periodRule"];

export const TIME_RULES: readonly { value: PeriodRule; label: string; detail: string }[] = [
  { value: "previous_week", label: "Last week", detail: "Monday to Sunday" },
  { value: "previous_month", label: "Last month", detail: "The first to the last day" },
  { value: "fixed", label: "Fixed dates", detail: "Always the same days" },
];

/** From Monday, with the number that the server uses. */
export const WEEK_DAYS: readonly { day: number; short: string; long: string }[] = [
  { day: 1, short: "Mon", long: "Monday" },
  { day: 2, short: "Tue", long: "Tuesday" },
  { day: 3, short: "Wed", long: "Wednesday" },
  { day: 4, short: "Thu", long: "Thursday" },
  { day: 5, short: "Fri", long: "Friday" },
  { day: 6, short: "Sat", long: "Saturday" },
  { day: 0, short: "Sun", long: "Sunday" },
];

export const timeWords = (config: Pick<SavedConfiguration, "periodRule" | "from" | "to">): string =>
  config.periodRule === "fixed" && config.from && config.to
    ? periodWords(config)
    : (TIME_RULES.find(({ value }) => value === config.periodRule)?.label ?? "");

/** When it is sent next, or that the last one did not go out. "" when nothing is sent. */
export function sendWords(schedule: ReportSchedule | null | undefined, zone: string): string {
  if (!schedule?.id || schedule.state !== "active") return "";
  if (schedule.failureCode) return "The last one was not sent to everybody";
  const next = momentWords(schedule.nextOccurrenceUTC, zone);
  return next ? `Next time: ${next}` : "";
}

export const SOMEBODY_CHANGED = "This report was changed in the meantime. Load it again, then make your change once more.";

/** Why it did not work. null: no answer came, so nobody knows. */
export function savedErrorText(error: unknown): string | null {
  const { status, code, message } = (error ?? {}) as { status?: unknown; code?: unknown; message?: unknown };
  if (code === "access_changed") return notAvailableText;
  if (status === 409) return SOMEBODY_CHANGED;
  if (status === 400 && typeof message === "string" && /recipient/i.test(message))
    return "Somebody in the list cannot get reports any more. Take this person out, then save again.";
  return copyErrorText(error);
}
