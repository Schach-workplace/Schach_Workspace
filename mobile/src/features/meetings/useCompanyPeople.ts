import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { companyPeople, everybody } from "../../../../shared/communication/companyPeople";
import { client } from "../../client";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { Person } from "../shell/workspaceTypes";

const get = (path: string) => client.request<unknown>(path);

/** Every colleague of the company, for invitations and for the names in a meeting. */
export function useCompanyPeople(company: string) {
  const read = () => companyPeople.read(company);
  const { people, state } = useSyncExternalStore(companyPeople.subscribe, read, read);
  useEffect(() => void companyPeople.load(company, get), [company]);
  const retry = useCallback(() => void companyPeople.load(company, get, true), [company]);
  return { people, state, retry };
}

const NOBODY: Person[] = [];

/**
 * Everybody a person can write to or take into a group, a channel or a space: the whole company, not only the own team
 * and department (owner, 1 January 2027). Without `me`; "" keeps everybody.
 */
export function useEverybody(company: string, known: readonly Person[] = NOBODY, me = "") {
  const { people: directory, state, retry } = useCompanyPeople(company);
  const people = useMemo(() => everybody(known, directory, me), [known, directory, me]);
  return { people, failed: state === "failed", retry };
}

/** The name of a person in a meeting. The workspace knows only the people that somebody works with. */
export function useMeetingNames(): (id: string) => string | undefined {
  const { company, work } = useWorkspace();
  const { people } = useCompanyPeople(company);
  const known = work?.people;
  return useMemo(() => {
    const names = new Map([...people, ...(known ?? [])].map(({ id, name }) => [id, name]));
    return (id: string) => names.get(id);
  }, [people, known]);
}
