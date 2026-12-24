// M6-T01.2: one goal and all its results. The app reads them again with every change of the work data; the page keeps
// the last answer meanwhile. When the server refuses the goal, nothing of it stays.
import { useEffect, useState } from "react";
import type { GoalDetail, GoalMeasurement } from "../../../../shared/goals/types";
import { client } from "../../client";
import { useExecutionRead } from "../../execution";
import { useWorkspace } from "../shell/WorkspaceProvider";

export type GoalResult = GoalMeasurement & {
  /** Another entry replaced this one. */
  corrected: boolean;
  /** The result before it that still counts. */
  before?: GoalMeasurement;
};

const instant = (one: GoalMeasurement) => Date.parse(one.effectiveAt);
const newerFirst = (a: GoalMeasurement, b: GoalMeasurement) =>
  instant(b) - instant(a) || b.effectiveAt.localeCompare(a.effectiveAt) || b.createdAt.localeCompare(a.createdAt);

/** The newest first. A corrected result stays in the list, but no other result is compared with it. */
export function resultsOf(measurements: readonly GoalMeasurement[]): GoalResult[] {
  const replaced = new Set(measurements.map((one) => one.correctsId).filter(Boolean));
  const sorted = [...measurements].sort(newerFirst);
  return sorted.map((one, at) => ({
    ...one,
    corrected: replaced.has(one.id),
    before: replaced.has(one.id)
      ? undefined
      : sorted.slice(at + 1).find((old) => !replaced.has(old.id) && instant(old) < instant(one)),
  }));
}

export type GoalPage = ReturnType<typeof useGoal>;

export function useGoal(id: string) {
  const goal = useExecutionRead<GoalDetail>(`/goals/${id}`);
  const history = useExecutionRead<{ measurements: GoalMeasurement[] }>(`/goals/${id}/measurements`);

  const [detail, setDetail] = useState<GoalDetail | null>(null);
  const [measurements, setMeasurements] = useState<GoalMeasurement[] | null>(null);
  const [gone, setGone] = useState(false);
  const [historyGone, setHistoryGone] = useState(false);
  if (goal.data && goal.data !== detail) {
    setDetail(goal.data);
    setGone(false);
  }
  if (goal.denied && !gone) {
    setGone(true);
    setDetail(null);
    setMeasurements(null);
  }
  const answer = history.data?.measurements;
  if (!goal.denied && !gone && answer && answer !== measurements) {
    setMeasurements(answer);
    setHistoryGone(false);
  }
  if (history.denied && !historyGone) {
    setHistoryGone(true);
    setMeasurements(null);
  }

  return {
    detail,
    /** Refused, or not there for this person. */
    gone,
    loading: goal.loading,
    failed: !!goal.error && !goal.denied,
    /** The server said it just now: only then something may be saved. */
    fresh: goal.ready && !!goal.data,
    /** null: not here yet, or refused. */
    measurements,
    historyLoading: history.loading,
    historyFailed: !!history.error && !history.denied,
    historyGone,
    reload: () => {
      goal.retry();
      history.retry();
    },
  };
}

/** True when this server can explain facts with AI. Without an answer the row stays hidden (G-KPI-C13). */
export function useExplainOffered(): boolean {
  const { company, foreground } = useWorkspace();
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    if (!foreground) return;
    let live = true;
    const generation = client.generation;
    client
      .request<{ operations?: Record<string, boolean> }>(`/companies/${company}/intelligence/capabilities`)
      .then((value) => {
        if (live && generation === client.generation) setOffered(value?.operations?.report_explanation === true);
      })
      .catch(() => {
        if (live) setOffered(false);
      });
    return () => {
      live = false;
    };
  }, [company, foreground]);
  return offered;
}
