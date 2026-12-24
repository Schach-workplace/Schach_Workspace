// M11-T23.2: one simple sentence for every warning of the server (backend/platform/planning_suggestions.go).
import type { PlanningWarning } from "../../../../shared/planning/types";
import { periodWords } from "../reports/reportWeeks";

export const WARNING_KINDS = [
  "undated_work",
  "recorded_zero_estimate",
  "missing_input",
  "prerequisite_unavailable",
  "dependency_order",
  "effort_with_recorded_zero",
  "declared_weekly_overcapacity",
  "overlapping_commitments",
] as const;
export type WarningKind = (typeof WARNING_KINDS)[number];

type Words = { task: string; person: string; week: string };

const SENTENCE: Record<WarningKind, (words: Words) => string> = {
  undated_work: ({ task }) => `${task} has no date`,
  recorded_zero_estimate: ({ task }) => `${task} has no planned hours`,
  missing_input: ({ task }) => `${task} has wrong dates or hours`,
  prerequisite_unavailable: ({ task }) => `${task} waits for a task that you cannot see`,
  dependency_order: ({ task }) => `${task} starts before the task it waits for is finished`,
  effort_with_recorded_zero: ({ person, week }) => `${person} has work${week}, but no working hours saved`,
  declared_weekly_overcapacity: ({ person, week }) => `${person} has too much work${week}`,
  overlapping_commitments: ({ task, person, week }) => `${task} is at the same time as another task of ${person}${week}`,
};

export const warningKey = ({ kind, week, taskId, drill }: PlanningWarning) =>
  [kind, week, taskId, drill.personId].join(":");

/** A task that waits for two others comes twice, with the same sentence. */
export const onceEach = (warnings: readonly PlanningWarning[]): PlanningWarning[] => [
  ...new Map(warnings.map((one) => [warningKey(one), one])).values(),
];

/** A kind of a newer server shows the words of the server. */
export function planningWarningText(
  { kind, title, week, drill, description }: PlanningWarning,
  nameOf: (id: string) => string | undefined,
): string {
  const sentence = Object.hasOwn(SENTENCE, kind) ? SENTENCE[kind as WarningKind] : undefined;
  if (!sentence) return title ? `${title}: ${description}` : description;
  return sentence({
    task: title || "A task",
    person: (drill.personId && nameOf(drill.personId)) || "Somebody",
    week: week ? ` in the week of ${periodWords({ from: week, to: week }, { year: false })}` : "",
  });
}
