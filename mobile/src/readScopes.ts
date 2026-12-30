import { readDetailEvidence } from "../../shared/readDetailEvidence";
import {
  ATTENTION_EVENT_KINDS,
  FINANCE_EVENT_KINDS,
  FULL_RESYNC_EVENT_KINDS,
  WORK_EVENT_KINDS,
  requiresSafeResync,
  type CommunicationEventKind,
} from "../../shared/communication/events";

interface NativeReadProjection {
  readBasis?: string;
  serverBasis?: string;
  me: { role: string; departmentId: string; managerId?: string; memberAccessEpoch?: number };
  tasks: unknown[];
  expenses: unknown[];
}
export function sameNativeReadBasis(
  previous: NativeReadProjection | null,
  next: NativeReadProjection,
): boolean {
  return (
    !!previous &&
    (previous.serverBasis ?? previous.readBasis) === (next.serverBasis ?? next.readBasis) &&
    previous.me.role === next.me.role &&
    previous.me.departmentId === next.me.departmentId &&
    previous.me.managerId === next.me.managerId &&
    previous.me.memberAccessEpoch === next.me.memberAccessEpoch
  );
}
type RightsPerson = { id: string; role: string; departmentId?: string; managerId?: string; memberAccessEpoch?: number; active?: boolean };
type RightsData = {
  me: RightsPerson & { companyPermissionEpoch?: number };
  company: { timezone?: string };
  people?: RightsPerson[];
  departments?: { id: string; headId?: string }[];
  projects?: { id: string; memberIds?: string[] | null }[];
};
/** Only what decides who may see what: no name, no email, no data. */
export type Rights = {
  own: string;
  epoch?: number;
  seesAll: boolean;
  people: Map<string, string>;
  heads: Map<string, string>; // of departments
  teams: Map<string, string>; // of projects
};
const personRights = ({ role, departmentId, managerId, memberAccessEpoch, active }: RightsPerson) =>
  JSON.stringify([role, departmentId, managerId, memberAccessEpoch, active]);
export const rightsOf = ({ me, company, people, departments, projects }: RightsData): Rights => ({
  own: JSON.stringify([personRights(me), company.timezone]),
  epoch: me.companyPermissionEpoch,
  seesAll: ["founder", "ceo", "admin"].includes(me.role),
  people: new Map((people ?? []).map((person) => [person.id, personRights(person)])),
  heads: new Map((departments ?? []).map(({ id, headId }) => [id, headId ?? ""])),
  teams: new Map((projects ?? []).map(({ id, memberIds }) => [id, [...(memberIds ?? [])].sort().join()])),
});
/** One is new with somebody in it, or has other people now. One that went away explains nothing. */
const changedIn = (before: Map<string, string>, now: Map<string, string>) =>
  [...now].some(([id, who]) => (before.get(id) ?? "") !== who);
/** Somebody is in a new one, and all that were there are as before. */
const onlyAdded = (before: Map<string, string>, now: Map<string, string>) =>
  [...now].some(([id, who]) => who !== "" && !before.has(id)) && [...before].every(([id, who]) => now.get(id) === who);
/**
 * The basis of the server covers every person of the company, so it changes for everybody when one person is added or
 * gets a new job title. True when nothing that this person sees can have become forbidden: the own rights and the rights
 * of all people that they see are the same. The server sends everybody whom a manager or a head leads, so a change that
 * is not in the list has nothing to do with this person. New people only add something.
 *
 * The epoch of the company goes up by one for each change of rights: of people, of the head of a department and of the
 * team of a project, but also of private development plans and of articles with chosen readers. Founder, CEO and admin
 * see all work and get all people, whoever has which role. So for them one step is harmless when the lists show the
 * person, the department or the project that it belongs to. Every other step can hide something.
 *
 * Everybody else: one step is harmless only when it is a new project with a team, for example the one that this person
 * just made. That adds something and hides nothing. A changed team can come with a new owner, so it does not count.
 *
 * @param own the one step is a save of this person that changes none of these lists, see ownRightsStep.ts
 */
export function keepsRights(before: Rights, now: Rights, own = false): boolean {
  // A server that does not count the changes: nobody knows what changed, so nothing may stay
  if (now.epoch === undefined || before.own !== now.own) return false;
  const same = [...before.people].every(([id, rights]) => now.people.get(id) === rights);
  if (before.epoch === now.epoch) return same;
  if (now.epoch !== (before.epoch ?? NaN) + 1) return false;
  if (own) return same;
  if (!now.seesAll) return same && !changedIn(before.heads, now.heads) && onlyAdded(before.teams, now.teams);
  const personChanged = !same || now.people.size !== before.people.size;
  return personChanged || changedIn(before.heads, now.heads) || changedIn(before.teams, now.teams);
}
export function confirmedNativeWork<T extends NativeReadProjection>(
  previous: T | null,
  bootstrap: T,
): T {
  return {
    ...bootstrap,
    tasks: sameNativeReadBasis(previous, bootstrap) ? previous!.tasks : [],
    expenses: sameNativeReadBasis(previous, bootstrap)
      ? previous!.expenses
      : [],
  };
}
export async function readWorkPages<T>(
  read: <R>(path: string) => Promise<R>,
  company: string,
  key: string,
): Promise<T[]> {
  const rows: T[] = [];
  let cursor = "";
  const seen = new Set<string>();
  do {
    const params = new URLSearchParams({ limit: "100" });
    if (key === "tasks") params.set("includeAssignment", "1");
    if (cursor) params.set("cursor", cursor);
    const page = await read<Record<string, unknown>>(
      `/companies/${encodeURIComponent(company)}/${key}?${params}`,
    );
    rows.push(...(page[key] as T[]));
    if (!page.hasMore) return rows;
    cursor = page.cursor as string;
    if (!cursor || seen.has(cursor)) throw Error("Invalid work page cursor.");
    seen.add(cursor);
  } while (true);
}
export function nativeEventScope(
  kind: string,
): "tasks" | "finance" | "attention" | "all" | "" {
  if (WORK_EVENT_KINDS.includes(kind as CommunicationEventKind)) return "tasks";
  if (ATTENTION_EVENT_KINDS.includes(kind as CommunicationEventKind)) return "attention";
  if (FINANCE_EVENT_KINDS.includes(kind as CommunicationEventKind)) return "finance";
  // Access changes and kinds this build does not recognise resync everything.
  if (FULL_RESYNC_EVENT_KINDS.includes(kind) || requiresSafeResync(kind)) return "all";
  return "";
}
export async function readNativeDetail<T>(
  read: <R>(path: string) => Promise<R>,
  path: string,
  key: "task" | "expense",
): Promise<T> {
  return readDetailEvidence<T>(read, path, key);
}
