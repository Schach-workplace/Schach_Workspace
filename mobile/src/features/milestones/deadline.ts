// M11-T21.4, M11-T32.3: an end date with or without a time, as it is typed in a form, and what the server gets of it. Pure.
import type { Commitment } from "../../../../shared/business/types";
import { DeadlineChoiceError, deadlineLocalTime, workDeadline } from "../../workDates";

export type DeadlineValue = {
  dueDate: string;
  timed: boolean;
  time: string; // "16:00"
  zone: string;
  /** Only for a clock time that comes twice on one day: the chosen one. */
  instant: string;
};

export type DeadlineRead = {
  deadline?: Pick<Commitment, "dueDate" | "deadlineMode" | "dueAt" | "dueTimezone">;
  /** The two moments of a clock time that comes twice. */
  choices: string[];
  problem?: { place: "date" | "time" | "instant"; text: string };
};

export function readDeadline({ dueDate, timed, time, zone, instant }: DeadlineValue): DeadlineRead {
  if (!dueDate) return { choices: [], problem: { place: "date", text: "Choose a date." } };
  if (!timed) return { deadline: workDeadline(dueDate, "", zone), choices: [] };
  if (!time) return { choices: [], problem: { place: "time", text: "Choose a time." } };
  try {
    return { deadline: workDeadline(dueDate, time, zone), choices: [] };
  } catch (error) {
    if (!(error instanceof DeadlineChoiceError))
      return {
        choices: [],
        problem: { place: "time", text: "This time does not exist on this day. Choose another one." },
      };
    const choices = error.candidates;
    return choices.includes(instant)
      ? { deadline: workDeadline(dueDate, time, zone, instant), choices }
      : { choices, problem: { place: "instant", text: "Choose which one." } };
  }
}

const momentOf = (instant: string) => {
  const at = new Date(instant);
  return Number.isNaN(at.getTime()) ? "" : at.toISOString();
};

/** What stands in the form for a saved date. */
export function deadlineValue(saved: Partial<Commitment>, companyZone: string): DeadlineValue {
  const zone = saved.dueTimezone || companyZone;
  const instant = saved.deadlineMode === "timed" ? momentOf(saved.dueAt ?? "") : "";
  return {
    dueDate: saved.dueDate ?? "",
    timed: !!instant,
    time: instant ? deadlineLocalTime(instant, zone) : "",
    zone,
    instant,
  };
}

/** The server asks for a reason only when it is really another date. */
export function sameDeadline(one: Partial<Commitment>, other: Partial<Commitment>): boolean {
  const timed = one.deadlineMode === "timed";
  if (timed !== (other.deadlineMode === "timed") || (one.dueDate ?? "") !== (other.dueDate ?? "")) return false;
  return (
    !timed || (momentOf(one.dueAt ?? "") === momentOf(other.dueAt ?? "") && one.dueTimezone === other.dueTimezone)
  );
}
