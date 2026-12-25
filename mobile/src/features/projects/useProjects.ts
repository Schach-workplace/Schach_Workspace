// M11-T20.1: the projects that this person may see, with search and filters. Moved out of ExecutionControls.tsx, which
// still uses it for its old list.
import { useMemo, useState } from "react";
import { useExecutionRead, type ExecutionProject } from "../../execution";
// Not from features/shell: the old list and its tests use this hook too
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { ProjectCounts } from "./projectProgress";

/** An older server does not send the numbers. */
export type ListedProject = ExecutionProject & { summary?: ProjectCounts };
export interface ProjectFilters {
  search: string; // name, owner or department
  status: string; // "": every status
  departmentId: string; // "": every department
}
export interface ProjectEntry {
  project: ListedProject;
  owner?: string; // absent: a person this one may not see
  department?: string;
}
type Status = ExecutionProject["status"] | "";

const CREATORS = ["founder", "ceo", "admin", "head", "manager"];
/** Who may make a project (G-PROJ-C01). */
export const mayCreateProject = (role: string) => CREATORS.includes(role);
const noFilters:ProjectFilters = { search: "", status: "", departmentId: "" };

/** @param counts also ask for the numbers of tasks in each project */
export function useProjects(startStatus: Status = "", { counts = false } = {}) {
  const w = useWorkspace();
  const read = useExecutionRead<{ projects: ListedProject[] }>(counts ? "/projects?counts=true" : "/projects");
  const [filters, setFilters] = useState<ProjectFilters>({ ...noFilters, status: startStatus });

  // The app reads the list again with every news. The last answer stays meanwhile, for the same access only
  const live = w.foreground ? w.work : null;
  const scope = [w.company, w.session?.user.id, w.policyEpoch, live?.readBasis].join(":");
  const [kept, setKept] = useState<{ scope: string; projects: ListedProject[] }>();
  const fresh = read.data?.projects;
  if (fresh && (kept?.projects !== fresh || kept.scope !== scope)) setKept({ scope, projects: fresh });
  else if (read.denied && kept) setKept(undefined);
  const projects = fresh ?? (live && !read.denied && kept?.scope === scope ? kept.projects : undefined);

  const people = live?.people;
  const departments = live?.departments;
  const all = useMemo<ProjectEntry[] | undefined>(() => {
    const owners = new Map(people?.map(({ id, name }) => [id, name]));
    const places = new Map(departments?.map(({ id, name }) => [id, name]));
    return projects?.map((project) => ({
      project,
      owner: owners.get(project.ownerId),
      department: places.get(project.departmentId),
    }));
  }, [projects, people, departments]);

  const visible = useMemo(() => {
    const query = filters.search.trim().toLocaleLowerCase();
    return (all ?? []).filter(
      ({ project, owner, department }) =>
        (!filters.status || project.status === filters.status) &&
        (!filters.departmentId || project.departmentId === filters.departmentId) &&
        [project.name, owner, department].filter(Boolean).join(" ").toLocaleLowerCase().includes(query),
    );
  }, [all, filters]);

  return {
    /** The answer of the server itself: loading, error, denied, retry. */
    read,
    /** undefined: there is no list yet. */
    all,
    visible,
    filters,
    change: (values: Partial<ProjectFilters>) => setFilters((old) => ({ ...old, ...values })),
    /** Every status and every department. */
    clear: () => setFilters(noFilters),
    departments: departments ?? [],
    mayCreate: !!live && mayCreateProject(live.me.role),
  };
}
