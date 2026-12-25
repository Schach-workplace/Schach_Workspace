// M11-T10.2: the words of a department and of a group of people with the same manager.
import type { WorkDepartment } from "../../shell/workspaceTypes";
import type { DirectoryRow } from "./useDepartments";

export function headWords(
  { headId }: WorkDepartment,
  people: readonly { id: string; name: string; active: boolean }[],
): string {
  if (!headId) return "No head yet";
  // Not in the list: inactive, or a person this reader may not see
  return people.find(({ id, active }) => active && id === headId)?.name ?? "Not shown";
}

export const peopleWords = (count: number) => (count === 1 ? "1 person" : `${count} people`);

/** All rows of a group have the same manager, so the first one names it. */
export function managerWords({ managerName, managerKey }: DirectoryRow): string {
  if (managerName) return managerName;
  return managerKey === "Manager unavailable" ? "Manager not shown" : "No manager";
}
