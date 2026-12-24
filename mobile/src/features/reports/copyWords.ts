// M6-T06.1: the words of a fixed copy, its file and its numbers (G-KPI-D05). No code names and no IDs reach the page.
import type { ExportJob, HistoricalMetric, HistoricalRow, ReportArtifact } from "../../../../shared/reports/types";
import { companyDate, deadlineLocalTime, shiftDate } from "../../workDates";
import { dayLabel } from "../../ui/MonthGrid";
import { timeLabel } from "../../ui/TimeField";
import { notAvailableText } from "../shell/accessRule";
import { periodWords, type Period } from "./reportWeeks";

export type FileStep = "make" | "stop" | "share";
export type FileLook = "none" | "waiting" | "working" | "ready" | "failed" | "stopped" | "old";
export type FileState = {
  look: FileLook;
  title: string;
  detail: string;
  button: string;
  step: FileStep;
};

const FILES: Record<FileLook, FileState> = {
  none: { look: "none", title: "No file yet", detail: "A table with one line for each fact.", button: "Make the file", step: "make" },
  waiting: { look: "waiting", title: "Waiting", detail: "Your file is next in line.", button: "Stop", step: "stop" },
  working: { look: "working", title: "We make your file", detail: "You can leave this page. The Inbox tells you when it is ready.", button: "Stop", step: "stop" },
  ready: { look: "ready", title: "Ready", detail: "", button: "Share file", step: "share" },
  failed: { look: "failed", title: "Did not work", detail: "The file could not be made.", button: "Try again", step: "make" },
  stopped: { look: "stopped", title: "Stopped", detail: "No file was made.", button: "Try again", step: "make" },
  old: { look: "old", title: "Too old, make a new one", detail: "A file can be shared only for a short time.", button: "Make a new file", step: "make" },
};
const LOOK: Record<ExportJob["state"], FileLook> = {
  queued: "waiting",
  running: "working",
  ready: "ready",
  failed: "failed",
  cancelled: "stopped",
  expired: "old",
};

/** One text and one button for each state of the file. */
export function fileState(
  job: Pick<ExportJob, "state"> | undefined,
  artifact: Pick<ReportArtifact, "expiresAt"> | null | undefined,
  now: number,
  zone: string,
): FileState {
  if (!job) return FILES.none;
  if (job.state !== "ready") return FILES[LOOK[job.state]] ?? FILES.failed;
  if (!artifact || Date.parse(artifact.expiresAt) <= now) return FILES.old;
  return { ...FILES.ready, detail: `You can share it until ${momentWords(artifact.expiresAt, zone)}.` };
}

/** "23 December 2026, 5:30 pm" on the clock of the company. */
export function momentWords(instant: string, zone: string): string {
  const at = new Date(instant);
  if (!Number.isFinite(at.getTime())) return "";
  const day = companyDate(at, zone);
  return `${periodWords({ from: day, to: day })}, ${timeLabel(deadlineLocalTime(instant, zone))}`;
}

/** The server makes a copy only of days that are over. */
export function copyPeriod({ from, to }: Period, today: string): Period & { note: string } {
  const yesterday = shiftDate(today, -1);
  if (to <= yesterday) return { from, to, note: "" };
  if (from <= yesterday) return { from, to: yesterday, note: "Today is not over yet, so the copy ends yesterday." };
  const end = shiftDate(`${today.slice(0, 7)}-01`, -1);
  return { from: `${end.slice(0, 7)}-01`, to: end, note: "This time is not over yet, so the copy has the last full month." };
}

type MetricWords = { code: string; title: string };
/** The four tiles. */
export const MAIN_NUMBERS: readonly MetricWords[] = [
  { code: "state.cohort", title: "Work due" },
  { code: "state.done", title: "Done" },
  { code: "state.overdue", title: "Late" },
  { code: "state.blocked", title: "Blocked" },
];
export const MORE_NUMBERS: readonly MetricWords[] = [
  { code: "state.pending_review", title: "To review" },
  { code: "state.deadline_changed", title: "Deadline was moved" },
  { code: "state.actual_hours", title: "Hours on the work due" },
  { code: "acceptance.unique_tasks", title: "Accepted tasks" },
  { code: "acceptance.episodes", title: "Times that work was accepted" },
  { code: "acceptance.original_on_time", title: "On time, first deadline" },
  { code: "acceptance.current_on_time", title: "On time, last deadline" },
  { code: "effort.logged_hours", title: "Hours logged in this time" },
  { code: "effort.observed_hours", title: "Hours from older records" },
];
export const MISSING_NUMBERS: readonly MetricWords[] = [
  { code: "coverage.unknown_before", title: "Tasks without older history" },
  { code: "coverage.gaps", title: "Gaps in the history" },
  { code: "coverage.observed_time", title: "Older time records" },
  { code: "coverage.invalid_deadline", title: "Without a clear deadline" },
];
export const ALL_NUMBERS: readonly MetricWords[] = [...MAIN_NUMBERS, ...MORE_NUMBERS, ...MISSING_NUMBERS];
export const numberTitle = (code: string) => ALL_NUMBERS.find((one) => one.code === code)?.title ?? "Other number";

const short = (value: number) => String(Number(value.toFixed(1)));
const hours = (value: number) => (value === 1 ? "1 hour" : `${short(value)} hours`);

/** "12", "4.5 hours", "75%", "Not known". */
export function metricText({ unit, rate, value }: Pick<HistoricalMetric, "unit" | "rate" | "value">): string {
  if (unit === "percent") return rate === null ? "Not known" : `${short(rate)}%`;
  return unit === "hours" ? hours(value) : short(value);
}

/** "3 of 4", and Not complete when the server does not know everything. */
export function metricNote(metric: HistoricalMetric): string {
  const parts: string[] = [];
  if (metric.unit === "percent" && metric.rate !== null) parts.push(`${metric.numerator ?? 0} of ${metric.denominator ?? 0}`);
  if (metric.coverage.length) parts.push("Not complete");
  return parts.join(", ");
}

/** What changed from the older copy to this one: "+3", "-1.5 hours", "+5 points". */
export function changeWords(unit: string, delta: number, points: number | null): string {
  if (unit === "percent" && points === null) return "Not known";
  const change = Number((unit === "percent" ? (points ?? 0) : delta).toFixed(1));
  if (!change) return "Same";
  const sign = change > 0 ? "+" : "-";
  const size = Math.abs(change);
  if (unit === "hours") return sign + hours(size);
  return `${sign}${size}${unit === "percent" ? (size === 1 ? " point" : " points") : ""}`;
}

/** What a row of the copy says about its task. */
export function rowFact(row: HistoricalRow, zone: string): string {
  if (row.kind === "time") return [hours(row.hours ?? 0), row.entryDate ? dayLabel(row.entryDate) : ""].filter(Boolean).join(", ");
  if (row.kind === "coverage") return "History is missing";
  if (row.kind === "acceptance" && row.acceptedAtRaw && Number.isFinite(Date.parse(row.acceptedAtRaw)))
    return `Accepted ${dayLabel(companyDate(new Date(row.acceptedAtRaw), zone))}`;
  const day = row.state.current?.date;
  return day ? dayLabel(day) : "No date";
}

/** Sent, but no answer came. */
export const UNSURE = "We do not know yet if it worked. Check your internet, then try again. Nothing is made twice.";

/** Why a copy could not be made (G-KPI-A02). null: no answer came, so nobody knows. */
export function copyErrorText(error: unknown): string | null {
  const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown };
  if (typeof status !== "number" || status < 400 || status >= 500) return null;
  if (status === 429) return "You made many reports in the last hour. Try again later.";
  if (code === "range_too_large") return "This report is too big. Choose a shorter time.";
  if ([401, 403, 404].includes(status) || code === "access_changed")
    return notAvailableText;
  return "It did not work. Check the time and the filters, then try again.";
}
