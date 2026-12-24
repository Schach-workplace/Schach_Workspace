// M6-T02.2: the data of the page KPIs: the summary of this month in the time zone of the company, the tasks that
// are on the phone already, and the goals. A member has no KPIs, so nothing is asked for them (G-KPI-C03).
import { useMemo, useState } from "react";
import type { MeasuredGoal } from "../../../../shared/goals/types";
import { useExecutionRead } from "../../execution";
import { overviewAvailable } from "../../overviewModel";
import { HOME_ZONE } from "../home/homeParts";
import { monthOf } from "../home/monthNumber";
import { notAvailableText } from "../shell/accessRule";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { kpiTasks, tileDetails, type KpiSummary } from "./kpiNumbers";

export type KpiPart<T> = {
  /** Undefined: it loads, or it failed. */
  data?: T;
  /** Why there is nothing, in one sentence. */
  problem?: string;
  retry: () => void;
};

/**
 * The page reads again after every change of the work. The last answer stays until the new one is here, but only for
 * the same person, company, rights and month, and never after a refusal or an error.
 */
function useKept<T>(path: string, enabled: boolean): KpiPart<T> {
  const w = useWorkspace();
  const read = useExecutionRead<T>(path, enabled);
  const rights = [w.company, w.session?.user.id, w.work?.readBasis, w.policyEpoch, w.recordEpoch, path].join(":");
  const [kept, setKept] = useState<{ rights: string; data: T } | null>(null);
  if (read.data && kept?.data !== read.data) setKept({ rights, data: read.data });
  if (read.error && kept) setKept(null);
  const old = enabled && !read.error && kept?.rights === rights ? kept.data : undefined;
  return {
    data: read.data ?? old,
    problem: read.denied ? notAvailableText : read.error ? "This could not be loaded." : undefined,
    retry: read.retry,
  };
}

export function useKpis(now: Date) {
  const w = useWorkspace();
  const live = w.foreground ? w.work : null;
  const allowed = !!live && overviewAvailable(live.me.role);
  const zone = w.work?.company.timezone || HOME_ZONE;
  const { today, first, last } = monthOf(now, zone);

  // The whole month, not only until today: so the work due is the same number as on Home
  const summary = useKept<{ summary: KpiSummary }>(`/reports/tasks/summary?from=${first}&to=${last}`, allowed);
  const goals = useKept<{ goals: MeasuredGoal[] }>("/goals", allowed);

  const tiles = useMemo(() => {
    if (!live || !allowed) return null;
    const tasks = kpiTasks(live.tasks, now, zone);
    return { tasks, details: tileDetails(tasks, live.projects ?? []) };
  }, [live, allowed, now, zone]);

  return {
    /** "ready" only while the access is sure. */
    state: !live ? ("loading" as const) : allowed ? ("ready" as const) : ("notForYou" as const),
    zone,
    today,
    first,
    summary: { ...summary, data: summary.data?.summary } as KpiPart<KpiSummary>,
    goals: { ...goals, data: goals.data?.goals } as KpiPart<MeasuredGoal[]>,
    tiles,
  };
}
