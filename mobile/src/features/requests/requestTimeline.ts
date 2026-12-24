// M11-T25.1: the start values and the rules of "Set a timeline". No request and no look.
// The sheet that uses them (RequestTimeline) waits for its drawing. Until then ScheduleSheet of WorkRequestsScreen.tsx
// opens after Accept, with the same start values and rules.
import { shiftDate } from "../../workDates";
import type { RequestPerson } from "./useWorkRequests";

export interface Timeline {
  personId: string;
  start: string; // "2026-12-28"
  due: string;
  hours: string; // as typed
  reason: string;
  requesterChecks: boolean; // the person who asked checks the finished work (D-REQ-03)
}

export type TimelineProblem = { field: "personId" | "start" | "due" | "hours" | "reason"; text: string };

const HOURS_MAX = 10_000;
const REASON_MAX = 1000;
const LONGEST_WAIT = 180; // days

/** The server sends the person with the least work first. */
export function firstTimeline(people: readonly RequestPerson[], neededBy: string, today: string): Timeline {
  return {
    personId: people[0]?.id ?? "",
    start: today,
    due: neededBy || shiftDate(today, 7),
    hours: "4",
    reason: "",
    requesterChecks: true,
  };
}

/** The start moves behind the work that this person still has, and the delivery is never before the start. */
export function choosePerson(timeline: Timeline, person: RequestPerson, today: string): Timeline {
  const weeks = person.capacityHours > 0 ? person.remainingHours / person.capacityHours : 0;
  const start = shiftDate(today, Math.min(Math.ceil(weeks * 7), LONGEST_WAIT));
  return { ...timeline, personId: person.id, start, due: timeline.due < start ? start : timeline.due };
}

export const isLate = (due: string, neededBy: string) => !!neededBy && due > neededBy;

/** Everything that the server would refuse, in the order of the sheet. */
export function timelineProblems({ personId, start, due, hours, reason }: Timeline, neededBy: string): TimelineProblem[] {
  const problems: TimelineProblem[] = [];
  if (!personId) problems.push({ field: "personId", text: "Choose who does the work." });
  if (!start) problems.push({ field: "start", text: "Choose a start date." });
  if (!due) problems.push({ field: "due", text: "Choose when it is ready." });
  else if (start && due < start) problems.push({ field: "due", text: "It cannot be ready before the start." });
  const number = Number(hours);
  if (!Number.isFinite(number) || number < 0 || number > HOURS_MAX)
    problems.push({ field: "hours", text: "Enter hours from 0 to 10,000." });
  if (isLate(due, neededBy) && !reason.trim())
    problems.push({ field: "reason", text: "Say why it is later than needed." });
  else if (reason.trim().length > REASON_MAX)
    problems.push({ field: "reason", text: "Use at most 1,000 characters." });
  return problems;
}

/** What POST /work-requests/{id}/schedule takes. */
export const timelineBody = (timeline: Timeline, version: number) => ({
  expectedVersion: version,
  assigneeId: timeline.personId,
  startDate: timeline.start,
  dueDate: timeline.due,
  estimatedHours: Number(timeline.hours) || 0,
  reason: timeline.reason.trim(),
  requesterReviews: timeline.requesterChecks,
});
