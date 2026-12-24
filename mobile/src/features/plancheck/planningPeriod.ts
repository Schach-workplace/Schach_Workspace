// M11-T23.1: the time and the filters of Check the plan. The server reads at most 84 days, so nothing longer can be
// chosen. Pure.
import type { PlanningFilters } from "../../../../shared/planning/types";
import { shiftDate } from "../../workDates";

/** The most that the server reads together. */
export const MOST_DAYS = 84;

export type PlanFilters = Required<PlanningFilters>;

/** Eight weeks from the Monday of this week. */
export const startPeriod = (monday: string) => ({ from: monday, to: shiftDate(monday, 55) });

/** A period that the server reads: the end is not before the start and not after day 84. */
export function allowedPeriod(from: string, to: string): { from: string; to: string } {
  const last = shiftDate(from, MOST_DAYS - 1);
  return { from, to: to < from ? from : to > last ? last : to };
}

/** The same parameters, in the same order, as the web page. */
export const planningQuery = ({ from, to, ownerId = "", departmentId = "", projectId = "" }: PlanningFilters) =>
  new URLSearchParams({ from, to, ownerId, departmentId, projectId }).toString();
