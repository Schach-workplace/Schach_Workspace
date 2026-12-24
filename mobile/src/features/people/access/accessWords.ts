// M11-T11.2, M11-T16.3: what exactly changes for a person, line by line, before it is sent.
import { workspaceRoleLabels } from "../../../../../shared/workspaceNavigation";
import type { MembershipDefaults, PeoplePerson } from "../../../people";
import { membershipForSubmission, capacityValid, type CapacityDraft } from "../../../peopleCapacity";

export const roleWords = (role: string) => workspaceRoleLabels[role] ?? role;

export type ChangeLine = { label: string; from: string; to: string };
type Names = Record<"people" | "departments", readonly { id: string; name: string }[]>;

type Fields = Partial<MembershipDefaults> & CapacityDraft & { employeeId?: string };

/** Only what is different. A field that is not in `fields` stays as it is. */
export function changeLines(
  before: PeoplePerson,
  fields: Fields,
  { people, departments }: Names,
): ChangeLine[] {
  const after: Fields = capacityValid(fields) ? membershipForSubmission(fields) : { ...fields, capacityHours: undefined };
  const department = (id: string) => (id ? (departments.find((one) => one.id === id)?.name ?? "Not shown") : "None");
  const manager = (id: string) => (id ? (people.find((one) => one.id === id)?.name ?? "Not shown") : "Nobody");
  const plain = (words: string) => words || "Empty";
  const line = <K extends keyof Fields>(key: K, label: string, words: (value: string) => string): ChangeLine[] => {
    const next = after[key];
    const old = (before as Fields)[key] ?? "";
    return next === undefined || String(next) === String(old)
      ? []
      : [{ label, from: words(String(old)), to: words(String(next)) }];
  };
  return [
    ...line("role", "Role", roleWords),
    ...line("departmentId", "Department", department),
    ...line("managerId", "Reports to", manager),
    ...line("title", "Job title", plain),
    ...line("capacityHours", "Hours a week", plain),
    ...line("employeeId", "Employee ID", plain),
  ];
}

/** What a finished review set for a person, when the values from before are not known any more. */
export function fieldLines(
  { role, departmentId, managerId, title, capacityHours }: Partial<MembershipDefaults>,
  { people, departments }: Names,
): string[] {
  const named = (id: string, list: Names["people"]) =>
    list.find((one) => one.id === id)?.name ?? "Not shown";
  return [
    ...(role ? [`Role: ${roleWords(role)}`] : []),
    ...(departmentId === undefined ? [] : [`Department: ${departmentId ? named(departmentId, departments) : "None"}`]),
    ...(managerId === undefined ? [] : [`Reports to: ${managerId ? named(managerId, people) : "Nobody"}`]),
    ...(title ? [`Job title: ${title}`] : []),
    ...(capacityHours === undefined ? [] : [`Hours a week: ${capacityHours}`]),
  ];
}

export const changeWords =({ label, from, to }: ChangeLine) => `${label}: ${from} → ${to}`;
export const spokenChange = ({ label, from, to }: ChangeLine) => `${label} changes from ${from} to ${to}`;
