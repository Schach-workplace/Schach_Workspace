export interface SelectablePerson {
  id: string;
  name: string;
  active: boolean;
  role: string;
  departmentId?: string;
  employeeId?: string;
  email?: string;
}
export function selectionName(person: SelectablePerson, people: SelectablePerson[]) {
  const identity = person.employeeId || (people.some((other) => other.id !== person.id &&
    other.name.toLowerCase() === person.name.toLowerCase()) ? person.email || person.id : "");
  return identity ? `${person.name} · ${identity}` : person.name;
}
export function matchesPerson(p: SelectablePerson, query: string) {
  const term = query.trim().toLowerCase();
  return [p.name, p.employeeId, p.email].some((value) => value?.toLowerCase().includes(term));
}
export function selectablePeople(
  people: SelectablePerson[],
  excludeIds: string[] = [],
  query = "",
  includeViewers = false,
) {
  return people.filter(
    (p) =>
      p.active &&
      (includeViewers || p.role !== "viewer") &&
      !excludeIds.includes(p.id) &&
      matchesPerson(p, query),
  );
}
