// M6-T05.2: the data of the page Reports: the filters, the numbers of the server, the weeks and the tasks
// behind a number. The server keeps the list behind the numbers for 5 minutes (its snapshot).
import { useEffect, useMemo, useState } from "react";
import { isTaskLate } from "../../../../shared/taskFilters";
import { client, NativeApiError } from "../../client";
import { useExecutionRead } from "../../execution";
import { companyDate, shiftDate } from "../../workDates";
import { notAvailableText } from "../shell/accessRule";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkTask } from "../shell/workspaceTypes";
import { isFinished } from "../tasks/taskGroups";
import { readWeeks, weeksOf, type Period } from "./reportWeeks";

export type ReportFilters = Period & { ownerId: string; departmentId: string; projectId: string };

type Counts = {
  cohort: number; // work due in the time
  done: number; // of the work due in the time
  accepted: number; // finished in the time, whenever it was due
  overdue: number;
  blocked: number;
  pending: number; // waits for a review
  changed: number; // the deadline was moved
};
export type TaskReport = {
  snapshot: string;
  timezone: string;
  generatedAt: string;
  summary: Counts & {
    rows: number; // all tasks of the report: due or accepted in the time
    needsAttention: number; // late, blocked or waiting for a review
    buckets: { start: string; end: string; count: number }[];
    departments?: Record<string, Counts>;
  };
};

export type ReportTime = "month" | "week" | "days30";
export const REPORT_TIMES: readonly { value: ReportTime; label: string }[] = [
  { value: "month", label: "This month" },
  { value: "week", label: "Last 7 days" },
  { value: "days30", label: "Last 30 days" },
];
export const periodOf = (time: ReportTime, today: string): Period => ({
  from: time === "month" ? `${today.slice(0, 7)}-01` : shiftDate(today, time === "week" ? -6 : -29),
  to: today,
});
export const startFilters = (today: string): ReportFilters => ({
  ...periodOf("month", today),
  ownerId: "",
  departmentId: "",
  projectId: "",
});

/** The parts of the list that the server knows. "" is all of it. */
export type ReportTab = "" | "commitments" | "accepted" | "exceptions";
export type ReportGroup = "open" | "accepted" | "late" | "blocked" | "review" | "moved";

const deadlineMoved = (task: WorkTask) =>
  !!(task.originalDueDate || task.originalDueAt) &&
  (task.dueDate !== task.originalDueDate ||
    (task.dueAt || "") !== (task.originalDueAt || "") ||
    (task.deadlineMode || "") !== (task.originalDeadlineMode || "") ||
    (task.dueTimezone || "") !== (task.originalDueTimezone || ""));

// The number comes from the server. `holds` finds the same tasks in its list, by the same rule
export const REPORT_GROUPS: Record<
  ReportGroup,
  {
    title: string;
    tab: ReportTab;
    count: (summary: Counts) => number;
    holds: (task: WorkTask, report: TaskReport) => boolean;
  }
> = {
  open: {
    title: "Not finished yet",
    tab: "commitments",
    count: ({ cohort, done }) => cohort - done,
    holds: (task) => !isFinished(task),
  },
  accepted: { title: "Accepted", tab: "accepted", count: ({ accepted }) => accepted, holds: () => true },
  late: {
    title: "Late",
    tab: "exceptions",
    count: ({ overdue }) => overdue,
    holds: (task, { generatedAt, timezone }) =>
      !isFinished(task) && isTaskLate(task, companyDate(new Date(generatedAt), timezone), Date.parse(generatedAt)),
  },
  blocked: {
    title: "Blocked",
    tab: "exceptions",
    count: ({ blocked }) => blocked,
    holds: ({ status }) => status === "blocked",
  },
  review: {
    title: "To review",
    tab: "exceptions",
    count: ({ pending }) => pending,
    holds: ({ status }) => status === "in_review",
  },
  moved: {
    title: "Deadline was moved",
    tab: "commitments",
    count: ({ changed }) => changed,
    holds: deadlineMoved,
  },
};

/** What went wrong, in one text with one next step (G-KPI-A02). */
export type ReportProblem = {
  kind: "refused" | "old" | "tooBig" | "failed";
  title: string;
  detail: string;
  next: string;
};
const PROBLEMS: Record<ReportProblem["kind"], ReportProblem> = {
  refused: {
    kind: "refused",
    title: notAvailableText.replace(/\.$/, ""),
    detail: "Load the report again to see what is open for you.",
    next: "Load again",
  },
  old: { kind: "old", title: "The list is out of date", detail: "", next: "Load again" },
  tooBig: { kind: "tooBig", title: "This report is too big", detail: "Choose a shorter time.", next: "Change" },
  failed: {
    kind: "failed",
    title: "We could not load the report",
    detail: "Check your internet, then try again.",
    next: "Try again",
  },
};
export const problemText = ({ title, detail }: ReportProblem) => `${title}.${detail ? ` ${detail}` : ""}`;

/** useExecutionRead gives the sentence of the server but not its code, so the sentence decides. */
export function problemOf({ error, denied }: { error?: string; denied?: boolean }): ReportProblem | null {
  if (denied) return PROBLEMS.refused;
  if (!error) return null;
  if (/new report summary/i.test(error)) return PROBLEMS.old;
  if (/\bnarrow\b/i.test(error)) return PROBLEMS.tooBig;
  return PROBLEMS.failed;
}

const summaryQuery = ({ from, to, ownerId, departmentId, projectId }: ReportFilters) => {
  const query = new URLSearchParams({ from, to });
  if (ownerId) query.set("ownerId", ownerId);
  if (departmentId) query.set("departmentId", departmentId);
  if (projectId) query.set("projectId", projectId);
  return query.toString();
};
const listQuery = (query: string, snapshot: string, tab: ReportTab) =>
  `${query}&snapshot=${encodeURIComponent(snapshot)}${tab ? `&tab=${tab}` : ""}`;

export function useReport() {
  const w = useWorkspace();
  const { company } = w;
  const live = w.foreground ? w.work : null;
  const zone = w.work?.company.timezone || "UTC";
  const today = companyDate(new Date(), zone);
  // null: nothing chosen yet, so the time is always the present month
  const [chosen, setFilters] = useState<ReportFilters | null>(null);
  const filters = chosen ?? startFilters(today);
  const query = summaryQuery(filters);

  const projects = useExecutionRead<{ projects: { id: string; name: string }[] }>("/projects");
  const summary = useExecutionRead<TaskReport>(`/reports/tasks/summary?${query}`);

  // The page reads again after every change of the work. The last numbers stay until the new ones are here,
  // but only for the same person, company, rights and filters, and never after a refusal or an error.
  const rights = [w.company, w.session?.user.id, w.work?.readBasis, w.policyEpoch, w.recordEpoch, query].join(":");
  const [kept, setKept] = useState<{ rights: string; report: TaskReport } | null>(null);
  if (summary.data && kept?.report !== summary.data) setKept({ rights, report: summary.data });
  if (summary.error && kept) setKept(null);
  const known =
    !live || summary.error ? undefined : (summary.data ?? (kept?.rights === rights ? kept.report : undefined));

  // The open list stays with the report it was opened from. null: after "Load again" it takes the newest
  const [opened, setOpened] = useState<{ rights: string; group: ReportGroup; report: TaskReport | null } | null>(null);
  const group = known && opened?.rights === rights ? opened.group : null;
  const source = group ? (opened?.report ?? known) : undefined;
  const rows = useExecutionRead<{ tasks: WorkTask[] }>(
    `/reports/tasks/rows?${listQuery(query, source?.snapshot ?? "", REPORT_GROUPS[group ?? "open"].tab)}&limit=100`,
    !!source,
    undefined,
    { refreshOnWorkspaceUpdate: false },
  );
  const tasks = useMemo(
    () => (group && source && rows.data ? rows.data.tasks.filter((task) => REPORT_GROUPS[group].holds(task, source)) : []),
    [group, source, rows.data],
  );

  // A refused list means that the numbers are not for this person any more either
  const refused = !!summary.denied || !!rows.denied;
  const report = refused ? undefined : known;
  const weeks = useWeeks(company, filters, rights, report);

  /** The server looks again at the rights and the age of the list, right before a file is made. */
  async function check(): Promise<ReportProblem | null> {
    if (!report) return PROBLEMS.failed;
    try {
      await client.request(`/companies/${company}/reports/tasks/rows?${listQuery(query, report.snapshot, "")}&limit=1`);
      return null;
    } catch (error) {
      const denied =
        error instanceof NativeApiError && ([401, 403, 404].includes(error.status) || error.code === "access_changed");
      return problemOf({ error: (error instanceof Error && error.message) || "No answer", denied });
    }
  }

  return {
    filters,
    setFilters,
    today,
    projects: projects.data?.projects ?? [],
    report,
    problem: live ? problemOf({ error: summary.error, denied: refused }) : null,
    loading: summary.loading,
    reload() {
      setOpened(null);
      summary.retry();
    },
    weeks,
    list: {
      group: report ? group : null,
      /** The report that the open list belongs to. */
      report: source,
      tasks,
      loading: rows.loading || (summary.loading && !!rows.error),
      problem: problemOf(rows),
      open: (next: ReportGroup) => setOpened(report ? { rights, group: next, report } : null),
      close: () => setOpened(null),
      reload() {
        setOpened((now) => now && { ...now, report: null });
        summary.retry();
      },
    },
    check,
    /** The address of the table file. */
    tablePath: (tab: ReportTab) =>
      `/companies/${company}/reports/tasks/export?${listQuery(query, report?.snapshot ?? "", tab)}`,
  };
}
export type ReportState = ReturnType<typeof useReport>;

type WeekRead = { rights: string; counts?: number[] }; // without counts: it failed

/** Accepted work by calendar week. A longer time shows the parts of the server with their real dates. */
function useWeeks(company: string, filters: ReportFilters, rights: string, report: TaskReport | undefined) {
  const { from, to, ownerId, departmentId, projectId } = filters;
  const weeks = useMemo(() => weeksOf({ from, to }), [from, to]);
  const [read, setRead] = useState<WeekRead | null>(null);
  const [tries, setTries] = useState(0);
  // The weeks are asked again only when the accepted work changed, not after every change in the company
  const accepted = report?.summary.accepted ? JSON.stringify(report.summary.buckets) : "";

  useEffect(() => {
    if (!weeks || !accepted) return;
    let current = true;
    const generation = client.generation;
    const finish = (counts?: number[]) => {
      if (current && generation === client.generation) setRead({ rights, counts });
    };
    readWeeks(weeks, async (week) => {
      const query = summaryQuery({ ...week, ownerId, departmentId, projectId });
      const answer = await client.request<TaskReport>(`/companies/${company}/reports/tasks/summary?${query}`);
      return answer.summary.accepted;
    }).then(finish, () => finish());
    return () => {
      current = false;
    };
  }, [company, weeks, accepted, rights, tries, ownerId, departmentId, projectId]);

  const now = read?.rights === rights ? read : null;
  const bars = !accepted
    ? []
    : weeks
      ? weeks.map((week, at) => ({ ...week, count: now?.counts?.[at] ?? 0 }))
      : (report?.summary.buckets ?? []).map(({ start, end, count }) => ({ from: start, to: end, count }));
  const state: "none" | "loading" | "failed" | "ready" = !accepted
    ? "none"
    : !weeks || now?.counts
      ? "ready"
      : now
        ? "failed"
        : "loading";
  return {
    byWeek: !!weeks,
    state,
    /** Only to be shown when the state is ready. */
    bars,
    retry() {
      setRead(null);
      setTries((count) => count + 1);
    },
  };
}
