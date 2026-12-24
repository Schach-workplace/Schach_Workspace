// M11-T27.1: the week, the filters and the reading of the workload, for the new page and for the old one.
// The server decides what a person may see: a refusal is told, never worked around.
import { useState } from "react";
import type { PlanningPerson, PlanningView } from "../../../../shared/planning/types";
import { useExecutionRead } from "../../execution";
import { companyDate, shiftDate } from "../../workDates";
import { useWorkspace } from "../shell/WorkspaceProvider";

/** The Monday of the week of this day. */
export const weekOf = (date: string) => shiftDate(date, -((new Date(`${date}T12:00Z`).getUTCDay() + 6) % 7));

/** The same parameters, in the same order, as the web page. Empty: everything this person may see. */
export const workloadQuery = ({ from, to, ownerId, departmentId }: {
  from: string;
  to: string;
  ownerId: string;
  departmentId: string;
}) => new URLSearchParams({ from, to, ownerId, departmentId }).toString();

const NO_FILTERS = { ownerId: "", departmentId: "" };
export type WorkloadFilters = typeof NO_FILTERS;

/** @param weeks How many weeks are read together, from the chosen one on. */
export function useWorkload(weeks: number) {
  const w = useWorkspace();
  const live = w.foreground ? w.work : null;
  const zone = w.work?.company.timezone ?? "UTC";
  const thisWeek = weekOf(companyDate(new Date(), zone));
  // Without the company its time zone is not known yet, so the week is not kept before. After that it stays,
  // also while the company data is away for a moment. A week that the person chose always stays.
  const [chosenFrom, setFrom] = useState<string | null>(() => (w.work ? thisWeek : null));
  const from = chosenFrom ?? thisWeek;
  if (chosenFrom === null && w.work) setFrom(thisWeek);
  const to = shiftDate(from, weeks * 7 - 1);

  // Filters belong to one company, person and set of rights
  const scope = `${w.company}:${w.session?.user.id}:${w.policyEpoch}`;
  const [filters, setFilters] = useState({ ...NO_FILTERS, scope });
  if (filters.scope !== scope) setFilters({ ...NO_FILTERS, scope });
  // Only people and departments that the server gave to this person. A filter goes away with them
  const owners = (w.work?.people ?? []).filter(({ active }) => active);
  const departments = w.work?.departments ?? [];
  const owner = owners.find(({ id }) => id === filters.ownerId);
  const department = departments.find(({ id }) => id === filters.departmentId);

  const query = workloadQuery({ from, to, ownerId: owner?.id ?? "", departmentId: department?.id ?? "" });
  const summary = useExecutionRead<PlanningView>(`/planning/summary?${query}`);
  const answer = summary.ready ? summary.data : undefined;

  // The page reads again after every change of the work. The last numbers stay until the new ones are here,
  // but only for the same person, company, rights, week and filters, and never after a refusal or an error.
  const rights = [scope, w.work?.readBasis, w.recordEpoch, query].join(":");
  const [kept, setKept] = useState<{ rights: string; view: PlanningView } | null>(null);
  if (answer && kept?.view !== answer) setKept({ rights, view: answer });
  if ((summary.error || summary.denied) && kept) setKept(null);
  const view =
    !live || summary.error || summary.denied
      ? undefined
      : (answer ?? (kept?.rights === rights ? kept.view : undefined));

  return {
    zone,
    thisWeek,
    from,
    to,
    setFrom: (week: string) => setFrom(week),
    owners,
    departments,
    owner,
    department,
    choose: (next: Partial<WorkloadFilters>) => setFilters((now) => ({ ...now, ...next })),
    clearFilters: () => setFilters((now) => ({ ...now, ...NO_FILTERS })),
    /** The tasks behind the numbers of one person. The server checks that they fit to exactly these numbers. */
    tasksPath: ({ drill }: PlanningPerson) =>
      `/planning/tasks?${query}&${new URLSearchParams({ projectionBasis: view?.projectionBasis ?? "", ...drill })}`,
    view,
    denied: !!summary.denied,
    error: summary.error,
    loading: !!summary.loading,
    reload: summary.retry,
  };
}
