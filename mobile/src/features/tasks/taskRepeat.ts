// M4-T02.1: repeating tasks. The server makes the next task when this one is done
// (backend/platform/automations.go), and only for a deadline without a time (deadlines.go).
export { nextRepeatDate } from "../../../../shared/taskRecurrence";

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
