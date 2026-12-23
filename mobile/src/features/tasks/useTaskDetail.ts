// M4-T05.1: reads one task, reads it again every 15 seconds, and saves changes with the check of the version.
// The old page (mobile/src/TaskDetailScreen.tsx) and the new pages use the same hook.
//
// An answer that comes late for another task, company, person or right is dropped. Before every change the app
// reads the task again: when its version is not the one on the screen, nothing is sent.
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { client } from "../../client";
import { readNativeDetail } from "../../readScopes";
import type { WorkTask } from "../shell/workspaceTypes";
import { answerLost, isConflict } from "./taskErrors";
import type { ReviewDecision, TaskChange, TaskDetailResponse, TaskPerson, TaskWorkspace } from "./types";

export const REFRESH_MS = 15_000;
export const TASK_CHANGED = "Task changed or access changed. Review current details before trying again.";

export type ActResult =
  | { kind: "saved" }
  /** Somebody else was faster. Nothing was sent, and the task on the screen is new. */
  | { kind: "changed" }
  | { kind: "failed"; error: unknown }
  /** Nothing to say: a second tap, or the person left the page or the company. */
  | { kind: "nothing" };

export interface ActCallbacks {
  /** Right after the server said yes, before the lists are read again. */
  committed?: () => void;
  /** After the lists are read again. */
  saved?: () => void;
  changed?: (message: string) => void;
  /** @param committed true: it is saved, only the reading after it failed. */
  failed?: (error: unknown, committed: boolean) => void;
  /**
   * Is this change already in the task? With it, a lost answer is not told as a failure, and a second try does
   * not send the change again.
   */
  landed?: (task: WorkTask) => boolean;
  /** Only an own change counts: a task that is there already was changed by somebody else, who must be heard. */
  ownOnly?: boolean;
  /** Try again on a red card, after its page was closed. Nothing is sent: the person must see the task first. */
  away?: () => void;
}

export type TickMarks = Readonly<Record<string, boolean>>;

export interface TickCallbacks {
  changed?: () => void;
  /** The ticks went back. marks: what the person had ticked, for Try again. */
  failed?: (error: unknown, marks: TickMarks) => void;
  away?: () => void;
}

/** One task with all its comments, time entries and files. */
export const readTask = (company: string, id: string) =>
  readNativeDetail<TaskDetailResponse>(
    (path) => client.request(path),
    `/companies/${company}/tasks/${id}`,
    "task",
  );

const withMarks = (task: WorkTask, marks: TickMarks): WorkTask => ({
  ...task,
  checklist: task.checklist?.map((item) => (item.id in marks ? { ...item, done: marks[item.id] } : item)),
});
const hasMarks = (task: WorkTask, marks: TickMarks) =>
  Object.entries(marks).every(([id, done]) => task.checklist?.find((item) => item.id === id)?.done === done);

/**
 * @param keepShown true on the new pages: a refresh without an answer keeps the task on the screen. An answer
 * that says no (401, 403, 404) always clears it.
 */
export function useTaskDetail(w: TaskWorkspace, id: string, { keepShown = false }: { keepShown?: boolean } = {}) {
  const [task, setTask] = useState<WorkTask | null>(null);
  const [people, setPeople] = useState<TaskPerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [failure, setFailure] = useState<unknown>(null);
  const [busyOwner, setBusyOwner] = useState<object | null>(null);
  const [wishes, setWishes] = useState<{ owner: object; marks: TickMarks } | null>(null);
  const pending = useRef<object | null>(null);
  const completionOwner = useRef<object | null>(null);
  const alive = useRef(true);
  const requestRevision = useRef(0);
  const shown = useRef<WorkTask | null>(null);
  const wanted = useRef<TickMarks>({});
  const tickRun = useRef<Promise<boolean> | null>(null);

  const actor = w.session?.user.id;
  const readBasis = w.work?.readBasis;
  const completionIdentity = useMemo(
    () => ({
      id,
      company: w.company,
      actor,
      readBasis,
      policyEpoch: w.policyEpoch,
      foreground: w.foreground,
    }),
    [id, w.company, actor, readBasis, w.policyEpoch, w.foreground],
  );
  const busy = busyOwner === completionIdentity;
  const path = `/companies/${w.company}/tasks/${id}`;

  useLayoutEffect(() => {
    completionOwner.current = completionIdentity;
    pending.current = null;
    wanted.current = {};
    tickRun.current = null;
    return () => {
      if (completionOwner.current === completionIdentity) completionOwner.current = null;
    };
  }, [completionIdentity]);

  function show(next: WorkTask | null) {
    shown.current = next;
    setTask(next);
  }

  async function load(background = false) {
    if (!w.foreground || !w.work) return;
    if (background && (pending.current || tickRun.current)) return;
    const revision = ++requestRevision.current;
    if (!background) setLoading(true);
    try {
      const value = await readTask(w.company, id);
      if (alive.current && revision === requestRevision.current) {
        show(value.task);
        setPeople(value.people ?? []);
        setError("");
        setFailure(null);
      }
    } catch (e) {
      if (alive.current && revision === requestRevision.current) {
        if (!(keepShown && shown.current && answerLost(e))) {
          show(null);
          setPeople([]);
        }
        setError((e as Error).message);
        setFailure(e);
      }
    } finally {
      if (alive.current && revision === requestRevision.current) setLoading(false);
    }
  }
  const reload = useEffectEvent(load);
  useEffect(() => {
    alive.current = true;
    const invalidate = () => {
      requestRevision.current++;
    };
    void Promise.resolve().then(() => reload());
    const timer = setInterval(() => void reload(true), REFRESH_MS);
    return () => {
      alive.current = false;
      invalidate();
      clearInterval(timer);
    };
  }, [id, w.company, w.foreground, readBasis, w.recordEpoch]);

  /** Sends one change or one decision, once. A second tap while it runs does nothing. */
  async function act(
    current: WorkTask,
    change: TaskChange | ReviewDecision,
    on: ActCallbacks = {},
  ): Promise<ActResult> {
    if (pending.current) return { kind: "nothing" };
    const attempt = {};
    const owner = completionOwner.current;
    if (!owner) {
      on.away?.();
      return { kind: "nothing" };
    }
    const generation = client.generation;
    const mine = () => completionOwner.current === owner && client.generation === generation;
    // The page is closed, but it is still the same person and company: a failure must be told all the same
    const left = () => keepShown && completionOwner.current === null && client.generation === generation;
    pending.current = attempt;
    setBusyOwner(completionIdentity);
    setError("");
    let committed = false;
    try {
      let base = current;
      if (tickRun.current) {
        // The own ticks go first. They raise the version, and that is no change of somebody else
        const ticked = await tickRun.current;
        if (!mine()) return { kind: "nothing" };
        if (!ticked) {
          // The tick has told its failure. Read the truth as soon as this attempt has ended
          void Promise.resolve().then(() => load(true));
          return { kind: "nothing" };
        }
        base = shown.current ?? current;
      }
      const fresh = await client.request<TaskDetailResponse>(path);
      if (!mine()) return { kind: "nothing" };
      const landedBefore = fresh.task.version !== base.version && !on.ownOnly && !!on.landed?.(fresh.task);
      if (fresh.task.version !== base.version && !landedBefore) {
        await w.refresh("tasks");
        if (mine()) await load();
        if (mine()) {
          setError(TASK_CHANGED);
          on.changed?.(TASK_CHANGED);
        }
        return { kind: "changed" };
      }
      if (!landedBefore) {
        try {
          if ("decision" in change)
            await client.request(path + "/review", "POST", { version: base.version, ...change });
          else await client.request(path, "PATCH", { version: base.version, ...change });
        } catch (e) {
          if (!mine() || !on.landed || !answerLost(e)) throw e;
          const after = await readTask(w.company, id).catch(() => null);
          if (!mine()) return { kind: "nothing" };
          if (!after || after.task.version === base.version || !on.landed(after.task)) throw e;
        }
      }
      if (!mine()) return { kind: "nothing" };
      committed = true;
      on.committed?.();
      await w.refresh("tasks");
      if (mine()) {
        on.saved?.();
        await load();
      }
      return { kind: "saved" };
    } catch (e) {
      if (!mine()) {
        if (committed) return { kind: "saved" };
        if (left()) {
          if (isConflict(e)) on.changed?.(TASK_CHANGED);
          else on.failed?.(e, false);
        }
        return { kind: "nothing" };
      }
      if (keepShown && !committed && isConflict(e)) {
        await load();
        if (mine()) on.changed?.(TASK_CHANGED);
        return { kind: "changed" };
      }
      setError((e as Error).message);
      on.failed?.(e, committed);
      return committed ? { kind: "saved" } : { kind: "failed", error: e };
    } finally {
      if (pending.current === attempt) {
        pending.current = null;
        if (mine()) setBusyOwner(null);
      }
    }
  }

  // One save after the other, so that two fast ticks do not cause a conflict with each other
  async function saveTicks(on: TickCallbacks): Promise<boolean> {
    const owner = completionOwner.current;
    const generation = client.generation;
    const mine = () =>
      owner !== null && completionOwner.current === owner && client.generation === generation;
    const left = () => keepShown && completionOwner.current === null && client.generation === generation;
    const drop = () => {
      const marks = wanted.current;
      wanted.current = {};
      setWishes(null);
      return marks;
    };
    let known = shown.current;
    if (!known) return false;
    try {
      const fresh = await client.request<TaskDetailResponse>(path);
      if (!mine()) return false;
      requestRevision.current++; // an older read must not come over the ticks
      setLoading(false);
      if (fresh.task.version !== known.version && !hasMarks(fresh.task, wanted.current)) {
        show(fresh.task);
        drop();
        on.changed?.();
        return false;
      }
      known = fresh.task;
      while (Object.keys(wanted.current).length) {
        const marks = wanted.current;
        if (!hasMarks(known, marks)) {
          const { checklist } = withMarks(known, marks);
          const answer: { version?: number } | undefined = await client.request<{ version?: number } | undefined>(path, "PATCH", {
            version: known.version,
            checklist,
          });
          if (!mine()) return false;
          known = { ...known, checklist, version: answer?.version ?? known.version + 1 };
        }
        requestRevision.current++;
        setLoading(false);
        show(known);
        const left = Object.fromEntries(
          Object.entries(wanted.current).filter(([item, done]) => marks[item] !== done),
        );
        wanted.current = left;
        setWishes(owner && Object.keys(left).length ? { owner, marks: left } : null);
      }
      return true;
    } catch (e) {
      if (!mine() && !left()) return false;
      const marks = drop();
      if (isConflict(e)) on.changed?.();
      else on.failed?.(e, marks);
      return false;
    }
  }

  /** Ticks one or more checks. They show at once and are saved in the order of the taps. */
  function tick(marks: TickMarks, on: TickCallbacks = {}) {
    const owner = completionOwner.current;
    if (!owner) on.away?.();
    if (!owner || !shown.current || pending.current) return;
    wanted.current = { ...wanted.current, ...marks };
    setWishes({ owner, marks: wanted.current });
    if (tickRun.current) return;
    const run = saveTicks(on);
    tickRun.current = run;
    void run.then(async () => {
      if (tickRun.current !== run) return;
      tickRun.current = null;
      if (pending.current) return; // the change that waited for the ticks reads everything again
      try {
        await w.refresh("tasks");
      } catch {
        // The ticks are saved. The lists read themselves again later
      }
      if (completionOwner.current === owner) await load(true);
    });
  }

  const marks = wishes?.owner === completionIdentity ? wishes.marks : null;
  return {
    /** With the ticks that are still being saved. */
    task: task && marks ? withMarks(task, marks) : task,
    people,
    loading,
    error,
    /** The error of the last reading, to see if the access is gone. */
    failure,
    setError,
    busy,
    load,
    act,
    tick,
  };
}

export type TaskDetail = ReturnType<typeof useTaskDetail>;
