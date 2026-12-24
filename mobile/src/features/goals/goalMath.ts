// M6-T01.1: the numbers and the sentence of a goal. Pure. The percent follows the same rule as the server
// (backend/platform/goal_measurements.go, attainment).
import type { MeasuredGoal } from "../../../../shared/goals/types";

export type GoalNumbers = Pick<MeasuredGoal, "baseline" | "target" | "current" | "unit">;

/** 0 to 100. null: it cannot be calculated, because start and target are the same or a number is missing. */
export function percentOfWay({ baseline, target, current }: Pick<GoalNumbers, "baseline" | "target" | "current">): number | null {
  if (![baseline, target, current].every(Number.isFinite) || target === baseline) return null;
  return Math.min(100, Math.max(0, ((current - baseline) / (target - baseline)) * 100));
}

export const lowerIsBetter = ({ baseline, target }: Pick<GoalNumbers, "baseline" | "target">) => target < baseline;

/** A whole percent. 100% is only said when the target is reached. */
export const percentText = (percent: number) => `${percent >= 100 ? 100 : Math.min(99, Math.round(percent))}%`;

const NUMBER = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 6 });
/** Without the small errors of decimal numbers: 3.2, never 3.2000000000000002. */
export const numberText = (value: number) => NUMBER.format(Number(value.toPrecision(12)));

const isPercent = (unit: string) => unit.trim() === "%";
/** "4.8%", "7 partners" */
export function valueText(value: number, unit: string): string {
  if (isPercent(unit)) return `${numberText(value)}%`;
  return `${numberText(value)} ${unit.trim()}`.trim();
}
/** The way between two results. Two percents differ by points: "1.8 points", "5 partners" */
export function wayText(way: number, unit: string): string {
  const number = numberText(Math.abs(way));
  if (isPercent(unit)) return `${number} ${number === "1" ? "point" : "points"}`;
  return `${number} ${unit.trim()}`.trim();
}

/**
 * True when somebody wrote a result, now or before the results were kept. A new goal starts with
 * measurementCoverageFrom and without an old value; its current value is only the start.
 */
export const hasResult = (
  goal: Pick<MeasuredGoal, "currentMeasurementId" | "legacyObservedCurrent" | "measurementCoverageFrom">,
) => !!goal.currentMeasurementId || goal.legacyObservedCurrent !== null || !goal.measurementCoverageFrom;

/** Start or target in a row. The value above says the unit already: "Started at 0". Without a result only this says it. */
export const endText = (
  value: number,
  goal: Pick<MeasuredGoal, "unit" | "currentMeasurementId" | "legacyObservedCurrent" | "measurementCoverageFrom">,
) => (hasResult(goal) && !isPercent(goal.unit) ? numberText(value) : valueText(value, goal.unit));

const reached = ({ baseline, target, current }: GoalNumbers) =>
  target < baseline ? current <= target : current >= target;

/** The line beside the number: "1.8 points above target" */
export function gapText(goal: GoalNumbers): string {
  if (goal.current === goal.target) return "Target reached";
  if (goal.baseline !== goal.target && reached(goal)) return "Target reached";
  return `${wayText(goal.current - goal.target, goal.unit)} ${goal.current > goal.target ? "above" : "below"} target`;
}

/** After the percent: "It fell 3.2 points. It must fall 1.8 more." */
export function waySentence(goal: GoalNumbers): string {
  const { baseline, target, current, unit } = goal;
  const moved = Number((current - baseline).toPrecision(12));
  const done = moved === 0 ? "It has not changed yet." : `It ${moved < 0 ? "fell" : "rose"} ${wayText(moved, unit)}.`;
  if (reached(goal)) return `${done} The target is reached.`;
  return `${done} It must ${lowerIsBetter(goal) ? "fall" : "rise"} ${numberText(Math.abs(current - target))} more.`;
}

export const noResultText = "No result yet.";
export const noWayText = "We cannot calculate the way, because start and target are the same.";
