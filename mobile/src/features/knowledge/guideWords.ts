// M11-T28, M11-T29: the dates and the readers of a guide in words.
import type { KnowledgeFields } from "../../../../shared/knowledge/types";
import { companyDate } from "../../workDates";

const NAMED = 3; // more names than this are only counted

/**
 * Who can read the guide after it is published: "only you and the reviewer", "you, the reviewer and Rahul".
 *
 * @param other the second person of the guide, seen from the person who holds the phone
 */
export function guideReaders(
  { audience, readerIds }: Pick<KnowledgeFields, "audience" | "readerIds">,
  other: "the reviewer" | "the writer",
  people: readonly { id: string; name: string }[],
): string {
  if (audience === "company") return "everybody in the company";
  if (!readerIds.length) return `only you and ${other}`;
  const names = readerIds.map((id) => people.find((person) => person.id === id)?.name ?? "somebody who left");
  if (names.length > NAMED) return `you, ${other} and ${names.length} chosen people`;
  return `${["you", other, ...names.slice(0, -1)].join(", ")} and ${names.at(-1)}`;
}

/** The first letter of a sentence. */
export const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "12 December", in another year "12 December 2025". day: "2026-12-12" */
export function longDay(day: string, today: string): string {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !MONTHS[month - 1] || !date) return "";
  return `${date} ${MONTHS[month - 1]}${day.slice(0, 4) === today.slice(0, 4) ? "" : ` ${year}`}`;
}

/** The day of an instant on the clock of the company. "" when there is none. */
export function longDayOf(instant: string, zone: string, today: string): string {
  const at = new Date(instant);
  return Number.isNaN(at.getTime()) ? "" : longDay(companyDate(at, zone), today);
}
