// M11-T11.1, M11-T16.1, M11-T17.1: who may change or end the access of whom. The server decides, with the same rules
// (people_membership.go, people_departure.go); here they only hide what it would refuse.
import { grantableRoles, isLeader } from "../../../invitationRules";

type Who = { id: string; role: string };

/** Role, department, manager and more. Nobody changes a person with a higher role. */
export const mayChangeAccess = (me: Who | undefined, person: Who | undefined) =>
  !!me && !!person && isLeader(me.role) && grantableRoles(me.role).includes(person.role);

/**
 * Another role, the end of the access, and bringing somebody back. Not for yourself, and two leaders of the same level
 * cannot do it to each other. Only founders can.
 */
export const mayEndAccess = (me: Who | undefined, person: Who | undefined) =>
  !!me &&
  !!person &&
  mayChangeAccess(me, person) &&
  me.id !== person.id &&
  (me.role === "founder" || !isLeader(person.role) || person.role !== me.role);

/** The roles to choose from. One role: it cannot be changed by this person. */
export function rolesFor(me: Who, person: Who, roles: readonly string[]): string[] {
  if (me.id !== person.id && !mayEndAccess(me, person)) return [person.role];
  return roles.filter((role) => grantableRoles(me.role).includes(role));
}

export const CHANGED_MEANWHILE = "version_conflict";

/** The server refused it, so nothing happened. Any other failure can be a lost answer. */
export const saidNo = (error: unknown) =>
  [400, 403, 404, 409, 410, 422].includes((error as { status?: number } | null)?.status ?? 0);

/** Why a change did not work, in one or two sentences. A rule of the company comes in the words of the server. */
export function refusalText(error: unknown): string {
  const { status, code, message } = (error ?? {}) as { status?: number; code?: string; message?: string };
  if (!status) return "No answer came, so we do not know if it worked. Check your internet, then look at the person.";
  if (code === CHANGED_MEANWHILE) return "Somebody changed this person meanwhile. Nothing was saved. Load again first.";
  return message || "It did not work. Try again.";
}
