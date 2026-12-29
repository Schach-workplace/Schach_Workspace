// M4-T01.2: who can be the owner and the reviewer of a new task, and which department it can have.
// The same rules as access.canCreate in backend/platform/permissions.go. The server decides; these
// lists only offer what it accepts.
import { canAdmin, ownsScope } from "../../taskCollaboration";
import type { PickPerson } from "../../ui/PersonPicker";
import type { Person, WorkData } from "../shell/workspaceTypes";

/** A viewer looks at tasks and creates none. */
export const mayCreateTask = (work: WorkData) => work.me.role !== "viewer";

/** @param chosen stays in the list, also when a project or a template chose this person. */
export function allowedOwners(work: WorkData, chosen = ""): Person[] {
  return work.people.filter((person) => person.active && (person.id === chosen || ownsScope(work, person.id)));
}

/** Somebody without people of their own: the owner is always that person. */
export function onlyOwnTasks(work: WorkData, owners: readonly Pick<Person, "id">[]): boolean {
  return owners.length === 1 && owners[0].id === work.me.id;
}

/** Nobody accepts the own work, and a viewer changes nothing. */
export function allowedReviewers(work: WorkData, ownerId: string): Person[] {
  return work.people.filter((person) => person.active && person.role !== "viewer" && person.id !== ownerId);
}

export function allowedCollaborators(work: WorkData): Person[] {
  return work.people.filter((person) => person.active);
}

export function allowedDepartments(work: WorkData, chosen = "") {
  return (work.departments ?? []).filter(
    ({ id }) => canAdmin(work) || id === work.me.departmentId || id === chosen,
  );
}

/** A head creates tasks only in the own department, so there it cannot be left out. */
export const needsDepartment = (work: WorkData) => work.me.role === "head" && !!work.me.departmentId;

type TaskOwner = Pick<Person, "id" | "name" | "departmentId"> & Partial<Pick<Person, "title" | "managerId">>;

export function taskOwners(work: WorkData, chosen: string, department = ""): TaskOwner[] {
  const owners = work.taskAssignments?.owners ??
    allowedOwners(work, chosen).filter(({ role }) => role !== "viewer");
  return department ? owners.filter((person) => person.departmentId === department) : owners;
}

export function taskDepartments(work: WorkData, chosen: string) {
  return work.taskAssignments?.departments ?? allowedDepartments(work, chosen);
}

export function assignmentName(work: WorkData, id: string) {
  return work.people.find((person) => person.id === id)?.name ??
    work.taskAssignments?.owners.find((person) => person.id === id)?.name;
}

export function taskReviewers(work: WorkData, ownerId: string, reviewerId: string): TaskOwner[] {
  const reviewers = allowedReviewers(work, ownerId);
  const assigned = work.taskAssignments?.owners.find(({ id }) => id === reviewerId && id !== ownerId);
  return assigned && !reviewers.some(({ id }) => id === assigned.id) ? [...reviewers, assigned] : reviewers;
}

/** Who may change a template that is for this person and department: the rule for creating a task there. */
export function mayManageTemplate(work: WorkData, ownerId: string, departmentId: string): boolean {
  const { me } = work;
  if (me.role === "viewer") return false;
  if (canAdmin(work)) return true;
  if (me.role === "head") return !!departmentId && departmentId === me.departmentId && ownsScope(work, ownerId);
  return ownsScope(work, ownerId) && (!departmentId || departmentId === me.departmentId);
}

/** People for the shared list: the own name comes first and says "(you)", the detail tells two equal names apart. */
export function asChoices(work: WorkData, people: readonly TaskOwner[]): PickPerson[] {
  const own = people.filter(({ id }) => id === work.me.id);
  return [...own, ...people.filter(({ id }) => id !== work.me.id)].map(({ id, name, title, departmentId }) => ({
    id,
    name: id === work.me.id ? `${name} (you)` : name,
    detail: [title, (work.taskAssignments?.departments ?? work.departments)?.find((department) => department.id === departmentId)?.name]
      .filter(Boolean).join(" \u00b7 ") || undefined,
  }));
}
