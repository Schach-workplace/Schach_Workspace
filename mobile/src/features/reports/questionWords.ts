// M6-T07.1: the 12 questions, their answers and what went wrong, in simple words. No look, no code names.
import {
  interpretReportQuestion,
  type ReportQuestionResult,
  type ReportQuestionSelection,
  type ReportQuestionTask,
} from "../../reportQuestions";
import { dayLabel } from "../../ui/MonthGrid";
import { timeLabel } from "../../ui/TimeField";
import { companyDate, deadlineLocalTime } from "../../workDates";
import { notAvailableText } from "../shell/accessRule";

export const QUESTION_WORDS: Record<ReportQuestionSelection, string> = {
  pending: "What is not finished?",
  overdue: "What is late?",
  deadlines: "When is each task due?",
  today: "What should I do today?",
  next_week: "What is due next week?",
  review: "What waits for a review?",
  my_reviews: "What should I review?",
  task_detail: "Who has a task, and what blocks it?",
  project_status: "How is a project going?",
  work_summary: "How much work does each person have?",
  period_report: "What was done in this time?",
  historical: "What does a fixed copy say?",
};
const SELECTIONS = Object.keys(QUESTION_WORDS) as ReportQuestionSelection[];
const plain = (words: string) =>
  words
    .trim()
    .replace(/[?!.]+$/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();

/** The question behind the words of a person. null: the app does not know it. */
export function findQuestion(written: string): ReturnType<typeof interpretReportQuestion> {
  const words = plain(written);
  const own = SELECTIONS.find((one) => plain(QUESTION_WORDS[one]) === words);
  return own ? { selection: own } : interpretReportQuestion(written);
}

const tasks = (count: number) => (count === 1 ? "1 task" : `${count} tasks`);
const shortNumber = (value: number) => String(Number(value.toFixed(1)));
export const hoursText = (value: number) => (value === 1 ? "1 hour" : `${shortNumber(value)} hours`);

const LISTS: Partial<Record<ReportQuestionSelection, { one: string; many: string; none: string }>> = {
  pending: { one: "is not finished", many: "are not finished", none: "Everything is finished." },
  overdue: { one: "is late", many: "are late", none: "Nothing is late." },
  deadlines: { one: "is in this list", many: "are in this list", none: "There are no tasks here." },
  today: { one: "needs you today", many: "need you today", none: "Nothing needs you today." },
  next_week: { one: "is due next week", many: "are due next week", none: "Nothing is due next week." },
  review: { one: "waits for a review", many: "wait for a review", none: "Nothing waits for a review." },
  my_reviews: { one: "waits for your review", many: "wait for your review", none: "Nothing waits for your review." },
};

/** The answer in one sentence with the number. */
export function answerSentence(selection: ReportQuestionSelection, result: ReportQuestionResult): string {
  const { project, period, workload, historical, metrics } = result;
  if (project) {
    const all = Object.values(project.counts).reduce((sum, count) => sum + count, 0);
    return `${project.name} has ${tasks(all)}. ${project.counts.done ?? 0} of them ${project.counts.done === 1 ? "is" : "are"} done.`;
  }
  if (period)
    return `${tasks(period.cohort)} ${period.cohort === 1 ? "was" : "were"} due in this time. ${period.done} of them ${period.done === 1 ? "is" : "are"} done.`;
  if (historical) return "These are the numbers of the copy. They do not change.";
  if (workload) return `${hoursText(workload.coverage.uniqueSelectedRemainingHours)} of work are left in this time.`;
  if (result.intent === "task_detail") {
    const [task] = result.tasks;
    if (!task) return "There is no such task.";
    return task.owner.name ? `${personText(task.owner)} has this task.` : "We do not know who has this task.";
  }
  const words = LISTS[selection] ?? { one: "is in this list", many: "are in this list", none: "There are no tasks here." };
  const { total } = metrics;
  return total ? `${tasks(total)} ${total === 1 ? words.one : words.many}.` : words.none;
}

export function personText(person: ReportQuestionTask["owner"]): string {
  if (!person.name) return "Unknown person";
  return person.state === "inactive" ? `${person.name} (left the company)` : person.name;
}

/** "Wed 23 Dec 2026, 4:30 pm" */
export function dueText(task: Pick<ReportQuestionTask, "due" | "dueState">, zone: string): string {
  if (task.dueState === "invalid") return "The date is not clear";
  if (!task.due?.date && !task.due?.at) return "No date";
  const { at, date, timezone } = task.due;
  if (!at || !Number.isFinite(Date.parse(at))) return dayLabel(date);
  const place = timezone || zone;
  return `${dayLabel(companyDate(new Date(at), place))}, ${timeLabel(deadlineLocalTime(at, place))}`;
}

const STATUS: Record<string, string> = {
  backlog: "Backlog",
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  in_review: "In review",
  done: "Done",
  cancelled: "Cancelled",
};
export const statusText = (status: string) => {
  const words = STATUS[status] ?? status.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What went wrong while asking, in one sentence with the next step. */
export function questionErrorText(error: unknown): string {
  const { status, code, message } = (error ?? {}) as { status?: unknown; code?: unknown; message?: unknown };
  if (status === 0) return "No internet, or the server did not answer. Try again.";
  if (typeof status !== "number") return "We could not get the answer. Try again.";
  if ([401, 403, 404].includes(status) || code === "access_changed") return notAvailableText;
  if (status === 409) return "The list has changed. Ask again to see it from the start.";
  if (code === "range_too_large") return "This takes too long. Choose a person, a project or a shorter time.";
  if (status === 429) return "You asked a lot in a short time. Try again later.";
  if (status === 400 || status === 422 || status === 413) {
    const said = typeof message === "string" ? message : "";
    if (/tasks match/i.test(said)) return "Many tasks have a name like this. Write the exact code of the task.";
    if (/84 report days/i.test(said)) return "This time is too long. Choose 84 days or less.";
    return "We did not understand this. Check what you chose, then try again.";
  }
  return "We could not get the answer. Try again in a moment.";
}

export const NOT_UNDERSTOOD = "We did not understand. Choose a question below, or write it in another way.";
export const CHANGED = "The answer has changed. Check what is here now, then share it again.";
export const NOT_PRINTED = "It was not printed. Try again.";
export const NOT_SHARED = "The file could not be shared. Try again.";
