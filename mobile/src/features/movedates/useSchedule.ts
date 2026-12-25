// M11-T32.1: new dates for several tasks in two steps. The preview changes nothing and shows the old and the new date.
// The second step moves all tasks together or none: the server refuses it when the preview is too old or when a task
// changed meanwhile. After a lost answer the same confirmation goes out again, so nothing moves twice.
import { useEffect, useEffectEvent, useState } from "react";
import type { PlanningFilters, PlanningView } from "../../../../shared/planning/types";
import { client } from "../../client";
import {
  useExecutionGuard,
  useExecutionMutation,
  useExecutionRead,
  type ProjectDetail,
  type ScheduleContext,
  type ScheduleProposalView,
} from "../../execution";
import { useRamInput } from "../../ramInput";
import { useWorkspace } from "../shell/WorkspaceProvider";
import { planningQuery } from "../plancheck/planningPeriod";
import { useKept } from "../projects/useProject";
import { useUnsavedForm } from "../shell/unsavedForm";
import type { WorkData, WorkTask } from "../shell/workspaceTypes";
import { accessLost, answerLost, isConflict } from "../tasks/taskErrors";
import { cannotMove, emptyMove, moveRow, MOST_TASKS, shiftOf, type MoveDraft, type MoveRow, type TaskEdit } from "./moveRules";

/** All tasks of a project, or the tasks that were ticked in Check the plan with the filters of that page. */
export type MoveSource =
  | { kind: "project"; projectId: string }
  | { kind: "plan"; ids: readonly string[]; filters: PlanningFilters };

export type RefusedTask = { id: string; title: string; why: string };
export type MoveAnswer =
  | { kind: "ok" }
  | { kind: "lost" }
  | { kind: "stale" }
  | { kind: "refused"; text: string; tasks: RefusedTask[] };

type Shown = { id: string; versions: Record<string, number> };
const NOTHING_SHOWN: Shown = { id: "", versions: {} };

/** `work` is the data of the open company, `tasks` are the tasks of the source. */
export function useSchedule(source: MoveSource, work: WorkData, tasks: readonly WorkTask[]) {
  const w = useWorkspace();
  const key = source.kind === "project" ? `project:${source.projectId}` : `plan:${[...source.ids].sort().join(",")}`;
  const form = "$move-dates:" + key;
  const start = emptyMove(source.kind === "plan" ? [...source.ids] : []);
  const [draft, setDraft, retireDraft] = useRamInput<MoveDraft>(form, "draft", start);
  const [shown, setShown, retireShown] = useRamInput<Shown>(form, "preview", NOTHING_SHOWN);
  const typed = JSON.stringify(draft) !== JSON.stringify(start) || !!shown.id;
  const sent = useUnsavedForm(typed);
  const previewing = useExecutionMutation("move-dates-preview:" + key);
  const applying = useExecutionMutation("move-dates-apply:" + key);
  const guard = useExecutionGuard(key);
  const [reading, setReading] = useState(false);

  const movable = tasks.filter((task) => !cannotMove(work, task));
  const fixed = tasks.flatMap((task) => {
    const why = cannotMove(work, task);
    return why ? [{ task, why }] : [];
  });
  const rows: MoveRow[] = movable
    .filter(({ id }) => draft.chosen.includes(id))
    .map((task) => moveRow(work, task, draft));

  // Step 2: the answer of the server, read again when the work changes
  const path = `/task-schedule/${shown.id}`;
  const read = useExecutionRead<{ proposal: ScheduleProposalView }>(path, !!shown.id);
  const live = w.foreground ? w.work : null;
  const scope = live && shown.id ? [w.company, w.session?.user.id, w.policyEpoch, live.readBasis, shown.id].join(":") : "";
  const proposal = useKept(scope, read.data?.proposal, !!read.denied);
  // Access lost: the typed reasons go away too. The page says it, and starts again without them
  const forgetTyped = useEffectEvent(() => {
    previewing.abandon();
    applying.abandon();
    retireDraft();
  });
  useEffect(() => {
    if (read.denied) void Promise.resolve().then(() => forgetTyped());
  }, [read.denied]);
  const [clock, setClock] = useState(() => Date.now());
  const ends = proposal ? Date.parse(proposal.expiresAt) : NaN;
  useEffect(() => {
    if (!Number.isFinite(ends)) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.max(0, ends - Date.now()) + 1);
    return () => clearTimeout(timer);
  }, [ends]);
  /** Tasks that somebody changed after the preview: the server will not move anything. */
  const outdated = (proposal?.rows ?? []).filter(
    (row) => shown.versions[row.taskId] !== undefined && shown.versions[row.taskId] !== row.version,
  );

  const problem = !rows.length
    ? "No task is chosen"
    : rows.length > MOST_TASKS
      ? `Choose at most ${MOST_TASKS} tasks`
      : draft.way === "days" && rows.some(({ byHand }) => !byHand) && shiftOf(draft) === null
        ? "Days must be from 1 to 366"
        : rows.some(({ problems }) => problems.date)
          ? "A date is missing"
          : rows.some(({ problems }) => problems.start)
            ? "Look at the start dates"
            : rows.some(({ problems }) => problems.reason)
              ? "A reason is missing"
              : "";

  const get = <T,>(address: string) => client.request<T>(`/companies/${w.company}${address}`);

  /** What the server must compare before it moves anything. */
  async function readContext(moved: readonly MoveRow[]): Promise<ScheduleContext> {
    if (source.kind === "plan") {
      const query = planningQuery(source.filters);
      const { projectionBasis } = await get<PlanningView>(`/planning/summary?${query}`);
      const ids = new URLSearchParams({ projectionBasis, taskIds: moved.map(({ task }) => task.id).join(",") });
      return (await get<{ context: ScheduleContext }>(`/planning/schedule-seed?${query}&${ids.toString()}`)).context;
    }
    const projects = [...new Set(moved.flatMap(({ task }) => (task.projectId ? [task.projectId] : [])))];
    const answers = await Promise.all(projects.map((id) => get<ProjectDetail>(`/projects/${id}`)));
    return { projects: answers.map(({ project }) => ({ id: project.id, version: project.version })), milestones: [] };
  }

  /** The server names no task when it refuses. So every chosen task is asked alone. */
  async function findRefused(moved: readonly MoveRow[]): Promise<RefusedTask[]> {
    const answers = await Promise.allSettled(
      moved.map(({ task }) => get<{ task: WorkTask }>(`/tasks/${encodeURIComponent(task.id)}`)),
    );
    return answers.flatMap((answer, index) => {
      const { id, title, version } = moved[index].task;
      if (answer.status === "rejected")
        return accessLost(answer.reason) ? [{ id, title, why: "You cannot open it any more" }] : [];
      const why =
        cannotMove(work, answer.value.task) || (answer.value.task.version === version ? "" : "Somebody changed it");
      return why ? [{ id, title, why }] : [];
    });
  }

  async function preview(): Promise<MoveAnswer> {
    if (reading || previewing.busy || problem) return { kind: "stale" };
    const changes = rows.flatMap(({ change }) => (change ? [change] : []));
    if (changes.length !== rows.length) return { kind: "stale" };
    const shift = shiftOf(draft);
    // One wish for all days goes out as such. With a date by hand in between, every date goes out by itself
    const together = draft.way === "days" && shift !== null && rows.every(({ byHand }) => !byHand);
    const current = guard();
    setReading(true);
    try {
      const context = await readContext(rows);
      if (!current()) return { kind: "stale" };
      const { proposal: made } = await previewing.execute<{ proposal: ScheduleProposalView }>("/task-schedule/preview", {
        method: together ? "calendar_day_shift" : "manual",
        ...(together ? { dayOffset: shift } : {}),
        changes,
        context,
      });
      setClock(Date.now());
      setShown({ id: made.id, versions: Object.fromEntries(changes.map((one) => [one.taskId, one.version])) });
      return { kind: "ok" };
    } catch (error) {
      if (!current()) return { kind: "stale" };
      // A preview moves nothing, so the next try can always be a new one
      previewing.abandon();
      if (answerLost(error)) return { kind: "lost" };
      const refused = accessLost(error) || isConflict(error) || statusIs(error, 409) ? await findRefused(rows) : [];
      if (!current()) return { kind: "stale" };
      return {
        kind: "refused",
        text: refused.length
          ? "Nothing was moved. These tasks cannot be moved now:"
          : statusIs(error, 409)
            ? "The plan changed meanwhile. Nothing was moved. Try again."
            : sentence(error),
        tasks: refused,
      };
    } finally {
      setReading(false);
    }
  }

  /** @param onMoved saved by the server. It comes before the rest of the app reads the tasks again. */
  async function apply(onMoved: () => void): Promise<MoveAnswer> {
    if (applying.busy || (!applying.attempt && !proposal)) return { kind: "stale" };
    const current = guard();
    let saved = false;
    try {
      await applying.execute(
        "/task-schedule/apply",
        applying.attempt?.payload ?? { proposalId: proposal?.id, expectedProposalVersion: proposal?.version },
        "POST",
        () => {
          saved = true;
          retireDraft();
          retireShown();
          sent();
          onMoved();
        },
      );
    } catch (error) {
      if (!saved) {
        if (!current()) return { kind: "stale" };
        if (answerLost(error)) return { kind: "lost" };
        if (statusIs(error)) applying.abandon();
        read.retry(); // it says which task changed
        return {
          kind: "refused",
          text: isConflict(error)
            ? "Nothing was moved. The preview is too old, or somebody changed a task."
            : `Nothing was moved. ${sentence(error)}`,
          tasks: [],
        };
      }
    }
    return { kind: "ok" };
  }

  const change = (patch: Partial<MoveDraft>) => setDraft((old) => ({ ...old, ...patch }));
  const edit = (id: string, patch: TaskEdit) =>
    setDraft((old) => ({ ...old, edits: { ...old.edits, [id]: { ...old.edits[id], ...patch } } }));

  return {
    draft,
    rows,
    movable,
    fixed,
    problem,
    typed,
    change,
    edit,
    toggle: (id: string, on: boolean) =>
      setDraft((old) => ({ ...old, chosen: on ? [...new Set([...old.chosen, id])] : old.chosen.filter((one) => one !== id) })),
    reasonForAll: (reason: string) =>
      setDraft((old) => ({
        ...old,
        edits: {
          ...old.edits,
          ...Object.fromEntries(rows.map(({ task: { id } }) => [id, { ...old.edits[id], reason }])),
        },
      })),

    preview,
    previewBusy: reading || previewing.busy,

    /** Step 2 is open. */
    showing: !!shown.id,
    proposal,
    proposalError: read.error,
    proposalDenied: !!read.denied,
    reloadProposal: read.retry,
    expired: !!proposal && (proposal.expired || ends <= clock),
    outdated,
    apply,
    applyBusy: applying.busy,
    /** Sent, but no answer came. Only the same confirmation can go out again. */
    unknown: !!applying.attempt && !applying.busy,
    /** Back to step 1. What was typed is still there. */
    backToChoose: () => {
      applying.abandon();
      setShown(NOTHING_SHOWN);
    },
    discard: () => {
      applying.abandon();
      retireDraft();
      retireShown();
      sent();
    },
  };
}

function statusIs(error: unknown, status?: number): boolean {
  const found = (error as { status?: unknown } | null)?.status;
  return status === undefined ? typeof found === "number" : found === status;
}

const sentence = (error: unknown) => (error instanceof Error && error.message.trim()) || "Try again in a moment.";

export type Schedule = ReturnType<typeof useSchedule>;
