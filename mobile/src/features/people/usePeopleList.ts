// M11-T09.1: the data and the choices of the page People. The people come from the workspace, the invitations from
// their own request, which only the company leaders may make.
import { useMemo, useState } from "react";
import { useExecutionRead } from "../../execution";
import { isLeader, type Invitation } from "../../invitationRules";
import { peopleDirectory } from "../../peopleDirectory";
import type { StatusName } from "../../ui/StatusBox";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";

export type PeopleStatus = "" | "active" | "inactive" | "invited" | "expired";
export type PeopleFilters = { departmentId: string; status: PeopleStatus };
export const noPeopleFilters: PeopleFilters = { departmentId: "", status: "" };

export type PeopleRow = {
  key: string;
  id: string;
  name: string; // "Rohan Mehta (you)"
  person: { id: string; name: string }; // for the picture: the name without "(you)"
  second: string;
  status?: StatusName; // nothing for an active person
  statusWord: string;
  invited: boolean; // the id is the id of the invitation
};

const STATUS: Record<string, StatusName | undefined> = {
  Inactive: "inactive",
  Invited: "invited",
  Expired: "expired",
};

/** Leaders and viewers get everybody from the server, the others only people linked to their work. */
export function countWords(work: WorkData, companyName: string): string {
  const people = work.people.filter(({ active }) => active);
  const words = (count: number) => (count === 1 ? "1 person" : `${count} people`);
  if (isLeader(work.me.role) || work.me.role === "viewer")
    return `${words(people.length)}${companyName ? ` in ${companyName}` : ""}`;
  return `${words(people.filter(({ id }) => id !== work.me.id).length)} you work with`;
}

export function usePeopleList() {
  const w = useWorkspace();
  const work = w.foreground ? w.work : null;
  const leader = isLeader(work?.me.role);
  const [search, setSearch] = useState("");
  const [chosen, setFilters] = useState(noPeopleFilters);
  const read = useExecutionRead<{ invitations?: Invitation[] | null }>("/invitations?status=pending", leader);
  const invitations = leader ? read.data?.invitations : null;
  const directory = useMemo(
    () => (work ? peopleDirectory(work, invitations ?? []) : { rows: [], invitations: [] }),
    [work, invitations],
  );

  // Without the right to see invitations this filter would show an empty list
  const filters: PeopleFilters =
    !leader && (chosen.status === "invited" || chosen.status === "expired") ? { ...chosen, status: "" } : chosen;
  const term = search.trim().toLowerCase();
  const me = work?.me.id;

  const names = new Map<string, number>();
  for (const { name } of directory.rows) names.set(name.toLowerCase(), (names.get(name.toLowerCase()) ?? 0) + 1);
  // The people by name, then you, then the invited ones
  const place = (row: (typeof directory.rows)[number]) => (row.invited ? 2 : row.id === me ? 1 : 0);
  const rows: PeopleRow[] = directory.rows
    .filter(
      (row) =>
        (!filters.departmentId || row.departmentId === filters.departmentId) &&
        (!filters.status || row.status.toLowerCase() === filters.status) &&
        row.search.includes(term),
    )
    .sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name))
    .map((row) => {
      // Two people with one name need something that tells them apart
      const twin = (names.get(row.name.toLowerCase()) ?? 0) > 1 ? row.employeeId || row.email : "";
      return {
        key: row.key,
        id: row.id,
        name: !row.invited && row.id === me ? `${row.name} (you)` : row.name,
        person: { id: row.id, name: row.name },
        second: [row.title, twin].filter(Boolean).join(", "),
        status: STATUS[row.status],
        statusWord: row.status,
        invited: row.invited,
      };
    });

  const companyName =
    work?.company.name || w.session?.companies.find(({ id }) => id === w.company)?.name || "";
  return {
    /** null: nothing to show yet. */
    work,
    leader,
    /** Everybody, for the old sheets that open from the menu. */
    directory,
    rows,
    count: work ? countWords(work, companyName) : "",
    search,
    setSearch,
    filters,
    setFilters,
    filterCount: Object.values(filters).filter(Boolean).length,
    /** Something is typed or chosen, so the list can be a part of all. */
    narrowed: !!term || !!filters.departmentId || !!filters.status,
    clear: () => {
      setSearch("");
      setFilters(noPeopleFilters);
    },
    invitations: {
      state: !leader || read.ready ? "ready" : read.error ? "failed" : "loading",
      retry: read.retry,
    } as const,
  };
}
export type PeopleList = ReturnType<typeof usePeopleList>;
