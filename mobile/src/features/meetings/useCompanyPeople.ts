import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { companyPeople } from "../../../../shared/communication/companyPeople";
import { client } from "../../client";
import { useWorkspace } from "../shell/WorkspaceProvider";

const get = (path: string) => client.request<unknown>(path);

/** Every colleague of the company, for invitations and for the names in a meeting. */
export function useCompanyPeople(company: string) {
  const read = () => companyPeople.read(company);
  const { people, state } = useSyncExternalStore(companyPeople.subscribe, read, read);
  useEffect(() => void companyPeople.load(company, get), [company]);
  const retry = useCallback(() => void companyPeople.load(company, get, true), [company]);
  return { people, state, retry };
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
