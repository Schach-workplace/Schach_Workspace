import { formatWorkDate } from "./workDates";
import type { ReportQuestionTask } from "./reportQuestions";

export const advice = {
  overdue: "Review overdue work",
  due_today: "Work due today",
  review_requested: "Review requested from you",
};

export const historicalLabels: Record<string, string> = {
  "acceptance.unique_tasks": "Unique accepted tasks",
  "acceptance.episodes": "Acceptance episodes",
  "state.open": "Open at the end of the period",
  "state.overdue": "Overdue at the end of the period",
  "effort.logged_hours": "Recorded effort",
};

export function personName(person?: ReportQuestionTask["owner"]) {
  if (!person?.name) return "Unknown";
  return person.state === "inactive"
    ? person.name + " (inactive)"
    : person.name;
}

export function taskDeadline(task: ReportQuestionTask, timezone: string) {
  if (task.dueState === "invalid") return "Invalid deadline";
  if (!task.due) return "No deadline";
  return formatWorkDate(
    task.due.at || task.due.date,
    task.due.timezone || timezone,
  );
}
