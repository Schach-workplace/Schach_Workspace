// M11-T23.1: the numbers and the warnings of the plan, and the tasks behind one of them. The same reads as in
// PlanningScreen.tsx, which keeps its own copy until the new planning page replaces it. The server decides what a person
// may see.
import { useState } from "react";
import type { PlanningDrill, PlanningTask, PlanningView, PlanningWarning } from "../../../../shared/planning/types";
import { useExecutionRead } from "../../execution";
import { companyDate } from "../../workDates";
import { useKept } from "../projects/useProject";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { weekOf } from "../workload/useWorkload";
import { allowedPeriod, planningQuery, startPeriod, type PlanFilters } from "./planningPeriod";

export type PlanProblem = "refused" | "tooBig" | "changed" | "failed" | null;

/** The hook gives only the words of an error, so the words decide. */
export function planProblem(denied: boolean | undefined, error: string | undefined): PlanProblem {
  if (denied) return "refused";
  if (!error) return null;
  if (/\bnarrow\b|at most 84/i.test(error)) return "tooBig";
  return /sources changed/i.test(error) ? "changed" : "failed";
}

export function usePlanningCheck(project = "") {
  const w = useWorkspace();
  const zone = w.work?.company.timezone || "Asia/Kolkata";
  const live = w.foreground ? w.work : null;

  // Filters belong to one company, person and set of rights. Without a choice the period moves with the days
  const scope = `${w.company}:${w.session?.user.id}:${w.policyEpoch}`;
  const start = { ownerId: "", departmentId: "", projectId: project };
  const [chosen, setChosen] = useState<{ scope: string; period?: { from: string; to: string } } & typeof start>({
    scope,
    ...start,
  });
  if (chosen.scope !== scope) setChosen({ scope, ...start });
  const period = chosen.period ?? startPeriod(weekOf(companyDate(new Date(), zone)));
  const owners = (w.work?.people ?? []).filter(({ active }) => active);
  const departments = w.work?.departments ?? [];
  const projects = w.work?.projects ?? [];
  // Only what the server gave to this person. A filter goes away with it. The project of the address always stays
  const has = (list: readonly { id: string }[], id: string) => (list.some((one) => one.id === id) ? id : "");
  const filters: PlanFilters = {
    ...period,
    ownerId: has(owners, chosen.ownerId),
    departmentId: has(departments, chosen.departmentId),
    projectId: chosen.projectId === project ? project : has(projects, chosen.projectId),
  };

  const query = planningQuery(filters);
  const summary = useExecutionRead<PlanningView>(`/planning/summary?${query}`);
  const rights = live ? [scope, live.readBasis, w.recordEpoch, query].join(":") : "";
  // The last numbers stay while the app reads again, never after an error
  const wrong = !!summary.denied || !!summary.error;
  const view = useKept(rights, summary.ready ? summary.data : undefined, wrong);
  const basis = summary.ready ? (summary.data?.projectionBasis ?? "") : "";
  const list = useExecutionRead<{ warnings: PlanningWarning[] }>(
    `/planning/warnings?${query}&projectionBasis=${basis}`,
    !!basis,
  );
  const warnings = useKept(rights, list.ready ? list.data?.warnings : undefined, wrong || !!list.error);

  return {
    zone,
    owners,
    departments,
    projects,
    filters,
    choose: (next: PlanFilters) => {
      const { from, to, ownerId, departmentId, projectId } = next;
      setChosen({ scope, period: allowedPeriod(from, to), ownerId, departmentId, projectId });
    },
    clear: () => setChosen({ scope, ...start }),
    view,
    problem: planProblem(summary.denied, summary.error),
    /** undefined: they are on their way. */
    warnings,
    warningsProblem: planProblem(list.denied, list.error),
    loading: summary.loading,
    /** The basis of the newest numbers: the tasks behind them are read with it. "" while they load. */
    basis,
    query,
    reload: summary.retry,
  };
}

/** The tasks behind a warning or a week. */
export function usePlanningTasks(query: string, basis: string, drill: PlanningDrill | null) {
  const w = useWorkspace();
  const about = drill
    ? new URLSearchParams({
        category: drill.category,
        ...(drill.week ? { week: drill.week } : {}),
        ...(drill.personId ? { personId: drill.personId } : {}),
      }).toString()
    : "";
  const read = useExecutionRead<{ tasks: PlanningTask[] }>(
    `/planning/tasks?${query}&projectionBasis=${basis}&${about}`,
    !!drill && !!basis,
  );
  const live = w.foreground ? w.work : null;
  const scope =
    live && drill ? [w.company, w.session?.user.id, w.policyEpoch, live.readBasis, query, about].join(":") : "";
  return {
    /** undefined: they are on their way, or there is a problem. */
    tasks: useKept(scope, read.ready ? read.data?.tasks : undefined, !!read.error),
    problem: planProblem(read.denied, read.error),
    retry: read.retry,
  };
}
