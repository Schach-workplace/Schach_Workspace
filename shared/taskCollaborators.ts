type Contact = { id: string; name: string; departmentId: string };

/** The owner filter is a form choice, not a limit on who can help. */
export function taskCollaborators(work: {
  people: readonly (Contact & { active: boolean })[];
  taskAssignments?: { owners: readonly Contact[]; collaborators?: readonly Contact[] };
}): readonly Contact[] {
  const directory = work.taskAssignments;
  if (directory?.collaborators) return directory.collaborators;
  // Older servers send company-wide owners and a scoped list of profiles.
  const active = work.people.filter((person) => person.active);
  if (!directory) return active;
  const people = new Set(active.map((person) => person.id));
  const extra = directory.owners.filter((person) => !people.has(person.id));
  return [...active, ...extra].sort((a, b) => a.name.localeCompare(b.name));
}
