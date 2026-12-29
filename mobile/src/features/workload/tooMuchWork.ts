// M11-T27.2: who has too much work, and the words of the page Workload. The rule is the one of the server
// (backend/platform/planning_suggestions.go): more hours left than the own weekly hours of the person.
import type { PlanningPerson, PlanningView } from "../../../../shared/planning/types";
import { firstName } from "../home/homeParts";

type Load = Pick<PlanningPerson, "capacityState" | "recordedCapacity" | "remainingHours" | "utilization">;

/** The same people as in the warnings of the server. Exactly full is not too much. */
export function hasTooMuchWork({ capacityState, recordedCapacity, remainingHours, utilization }: Load): boolean {
  if (capacityState === "recorded_zero") return remainingHours > 0;
  // The server compares before it rounds: 40.04 of 40 hours comes as 40 hours, but as 100.1 percent
  return capacityState === "recorded_positive" && (remainingHours > recordedCapacity || (utilization ?? 0) > 100);
}

export type WorkloadRow = {
  id: string;
  name: string;
  /** "46 of 44 h". Without weekly hours: "5 h" */
  hours: string;
  left: number;
  /** The own weekly hours. null: none or wrong ones are saved, so there is no bar. */
  weekly: number | null;
  tooMuch: boolean;
  /** Too much work, or work without weekly hours. */
  red: boolean;
  /** One sentence for the screen reader. */
  spoken: string;
};

const short = (hours: number) => Math.round(hours * 10) / 10;

/** Too much work first, then the most hours. */
export function workloadRows(people: readonly PlanningPerson[]): WorkloadRow[] {
  return people
    .map((person) => {
      const left = short(person.remainingHours);
      const weekly = person.capacityState === "recorded_positive" ? short(person.recordedCapacity) : null;
      const tooMuch = hasTooMuchWork(person);
      return {
        id: person.id,
        name: person.name,
        hours: weekly === null ? `${left} h` : `${left} of ${weekly} h`,
        left,
        weekly,
        tooMuch,
        red: tooMuch || (weekly === null && left > 0),
        spoken: [
          person.name,
          `${left} ${left === 1 ? "hour" : "hours"} left`,
          weekly === null ? "no working hours saved" : `${weekly} ${weekly === 1 ? "hour" : "hours"} a week`,
          tooMuch ? "too much work" : "",
        ]
          .filter(Boolean)
          .join(", "),
      };
    })
    .sort((a, b) => Number(b.red) - Number(a.red) || b.left - a.left || a.name.localeCompare(b.name));
}

/** "Ananya and Vikram have too much work this week." Empty: nobody has. */
export function tooMuchText(rows: readonly Pick<WorkloadRow, "name" | "tooMuch">[], when: string): string {
  const people = rows.filter(({ tooMuch }) => tooMuch).map(({ name }) => name.trim());
  if (!people.length) return "";
  const first = people.map(firstName);
  // Two people with the same first name need their full names
  const names = people.map((name, at) => (first.filter((one) => one === first[at]).length > 1 ? name : first[at]));
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  const who = shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0];
  return `${who} ${names.length > 1 ? "have" : "has"} too much work ${when}.`;
}

/** "3 tasks have no date and 2 have no hours, so the real work is more." Empty: nothing is missing. */
export function missingText({ undated, missingEstimate, recordedZeroEstimate }: PlanningView["coverage"]): string {
  const parts = [
    { count: undated, what: "no date" },
    { count: missingEstimate ?? recordedZeroEstimate, what: "no hours" },
  ]
    .filter(({ count }) => count > 0)
    .map(({ count, what }, at) => {
      const tasks = at ? "" : count === 1 ? " task" : " tasks";
      return `${count}${tasks} ${count === 1 ? "has" : "have"} ${what}`;
    });
  return parts.length ? `${parts.join(" and ")}, so the real work is more.` : "";
}
