// M4-T01.1: everything the new task form does, without its look. Moved from WorkScreen.tsx.
//
// Never two tasks: each try of the same values has the same retryKey (businessAttempts), and the server answers a
// key that it knows with the task it already made. While nobody knows if a try worked, the values are frozen.
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { ProjectDetail } from "../../../../shared/business/types";
import {
  beginAttempt,
  businessKey,
  clearAttemptScope,
  markAttemptCommitted,
  readAttempt,
  retireAttempt,
  useBusinessAttempt,
} from "../../businessAttempts";
import { client } from "../../client";
import { useExecutionGuard } from "../../execution";
import {
  emptyTaskDraft,
  projectAssignment,
  taskCreateDeadline,
  taskCreatePayload,
  taskCreateProblems,
  taskOwnerDefaults,
  type TaskCreateDraft,
} from "../../taskCreateModel";
import { companyDate } from "../../workDates";
import { keptForms, sendForm } from "../shell/keepForm";
import type { AppMessage } from "../shell/messages";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";
import { sentenceOf, statusOf } from "./taskErrors";
import { taskDepartments, taskOwners } from "./taskPeople";

/** The name of this form among the kept forms. */
export const TASK_FORM = "task/new";

export type CreateAnswer =
  | { kind: "created" }
  /** The server said no: nothing was made, and the form can be changed. */
  | { kind: "refused"; message: AppMessage }
  /** Nobody knows. The form is frozen until the same try gets its answer. */
  | { kind: "lost"; detail?: string };

type Assignment = NonNullable<TaskCreateDraft["manual"]>;

// What the app fills in by itself is not text that somebody can lose
const typed = (draft: TaskCreateDraft) => JSON.stringify({ ...draft, manual: undefined, beforeProject: undefined });

/**
 * Only an answer to the very first try proves that no task was made. The server checks the values before it looks
 * for the key, so a later "no" can also mean that the task is there and something else has changed since.
 */
const isRefusal = (error: unknown, firstTry: boolean) => {
  const status = statusOf(error) ?? 0;
  return firstTry && status >= 400 && status < 500 && status !== 408;
};

export function useCreateTask({ work, project, prefilled, onPrefilled, onProjectFailed }: {
  work: WorkData;
  project?: string; // the form opens for this project
  prefilled: boolean; // the project was filled in once: after a new start of the page the kept values count
  onPrefilled: () => void;
  onProjectFailed: (tryAgain: () => void) => void;
}) {
  const w = useWorkspace();
  const business = useBusinessAttempt<Record<string, unknown>>("task-create");
  const { attempt } = business;
  const captureProject = useExecutionGuard(TASK_FORM);
  const [clean, setClean] = useState(() => emptyTaskDraft(work));
  const [draft, setDraft] = useState(() => keptForms.read<TaskCreateDraft>(TASK_FORM) ?? clean);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [loadingProject, setLoadingProject] = useState("");
  const projectAsk = useRef(0);
  const [found, setFound] = useState<ProjectDetail["project"] | null>(null); // the project that is in the form

  const locked = busy || !!attempt;
  // An older try got its answer, also when this page was closed and opened again meanwhile. Then the sent words
  // are gone from the kept forms and must not stay here either: they would make a second task.
  const [hadAttempt, setHadAttempt] = useState(!!attempt);
  if (hadAttempt !== !!attempt) {
    setHadAttempt(!!attempt);
    if (!attempt) setDraft(keptForms.read<TaskCreateDraft>(TASK_FORM) ?? clean);
  }

  const changed = typed(draft) !== typed(clean);
  useEffect(() => {
    if (locked) return;
    if (changed) keptForms.keep(TASK_FORM, draft);
    else keptForms.drop(TASK_FORM);
  }, [draft, changed, locked]);

  const zone = work.company.timezone || "Asia/Kolkata";
  const deadline = useMemo(() => taskCreateDeadline(draft, zone), [draft, zone]);
  const today = companyDate(new Date(), zone);
  const problems = taskCreateProblems(draft, deadline, today);

  function update(change: Partial<TaskCreateDraft>) {
    if (!locked) setDraft((old) => ({ ...old, ...change }));
  }

  /** A choice of the person: a project does not change it any more. */
  function assign(change: Assignment) {
    if (locked) return;
    setDraft((old) => {
      const manual = { ...old.manual, ...change };
      const undecided = "reviewerId" in change ? old.undecided?.filter((one) => one !== "reviewer") : old.undecided;
      return { ...old, ...manual, manual, undecided };
    });
  }

  /** The department and the reviewer follow the owner, unless the person chose them. */
  function chooseOwner(id: string) {
    const person = taskOwners(work, draft.ownerId, draft.ownerDepartmentFilter).find((one) => one.id === id);
    if (locked || !person || person.id === draft.ownerId) return;
    setDraft((old) => {
      const defaults = taskOwnerDefaults(person, work);
      const manual = { ...old.manual, ownerId: id };
      if (work.taskAssignments) manual.departmentId = defaults.departmentId;
      const next = {
        ...old,
        ...defaults,
        ...manual,
        manual,
        beforeProject: old.projectId ? defaults : undefined,
        undecided: old.undecided?.filter((one) => one !== "owner"),
      };
      // The reviewer and the approval that the project asks for stay, also with another owner
      return found && found.id === old.projectId ? { ...next, ...projectAssignment(next, work, found) } : next;
    });
    // The form was opened again with its kept words, so the rules of its project are not here yet
    if (draft.projectId && found?.id !== draft.projectId) void loadProject(draft.projectId, false);
  }

  function chooseDepartment(id: string) {
    if (!work.taskAssignments) {
      assign({ departmentId: id });
      return;
    }
    if (locked || (id && !taskDepartments(work, draft.departmentId).some((department) => department.id === id))) return;
    setDraft((old) => {
      const owner = taskOwners(work, old.ownerId).find((one) => one.id === old.ownerId);
      const clearsOwner = owner?.departmentId !== id;
      const manual = { ...old.manual };
      if (id) manual.departmentId = id;
      else delete manual.departmentId;
      if (clearsOwner || id) manual.ownerId = clearsOwner ? "" : old.ownerId;
      return {
        ...old,
        ownerDepartmentFilter: id,
        departmentId: id,
        ...(clearsOwner ? {
          ownerId: "",
          reviewerId: manual.reviewerId ?? "",
          requiresApproval: manual.requiresApproval ?? !!found?.defaultRequiresApproval,
        } : {}),
        manual,
      };
    });
  }

  async function loadProject(id: string, prefill: boolean) {
    const isCurrent = captureProject();
    const generation = client.generation;
    const ask = ++projectAsk.current;
    const late = () => !isCurrent() || client.generation !== generation || ask !== projectAsk.current;
    setLoadingProject(id);
    try {
      const { project: read } = await client.request<ProjectDetail>(
        `/companies/${w.company}/projects/${encodeURIComponent(id)}`,
      );
      if (late()) return;
      setFound(read);
      // The project of the page that opened the form is not a change that somebody made
      if (prefill) {
        setClean((old) => ({ ...old, ...projectAssignment(old, work, read) }));
        onPrefilled();
      }
      setDraft((old) => ({ ...old, ...projectAssignment(old, work, read) }));
    } catch {
      if (!late()) onProjectFailed(() => void loadProject(id, prefill));
    } finally {
      if (ask === projectAsk.current) setLoadingProject("");
    }
  }

  function chooseProject(id: string) {
    if (locked) return;
    if (id) {
      if (id !== draft.projectId || loadingProject) void loadProject(id, false);
      return;
    }
    projectAsk.current++; // the answer for another project comes too late now
    setLoadingProject("");
    setDraft((old) => ({ ...old, ...projectAssignment(old, work) }));
  }

  // The page was opened for a project
  const openForProject = useEffectEvent(() => {
    if (!project || attempt || draft.projectId === project) return;
    if (prefilled && keptForms.read(TASK_FORM)) return;
    void loadProject(project, true);
  });
  useEffect(() => {
    void Promise.resolve().then(() => openForProject());
  }, []);

  /**
   * null: nothing was sent, because something is missing or a try is on its way.
   * @param again only the frozen try. "Try again" on a message card can be pressed long after its page is gone.
   */
  async function create({ again = false } = {}): Promise<CreateAnswer | null> {
    // Read now, not from the render: a card holds an old function
    const before = readAttempt<Record<string, unknown>>(business.scope);
    if (pending.current || (!before && (again || problems.length || loadingProject))) return null;
    pending.current = true;
    setBusy(true);
    const generation = client.generation;
    try {
      const { scope } = business;
      const now = before ?? beginAttempt(scope, taskCreatePayload(draft, deadline.value), businessKey());
      if (now.state !== "committed") {
        const sent = await sendForm({
          form: TASK_FORM,
          values: draft,
          failedTitle: "Task not created",
          send: () =>
            client.request<{ id: string }>(`/companies/${w.company}/tasks`, "POST", {
              ...now.payload,
              retryKey: now.retryKey,
            }),
        });
        // Another company or person by now: their page says nothing about this task
        if (client.generation !== generation) return null;
        if (!sent.sent) {
          if (!isRefusal(sent.error, !before))
            return { kind: "lost", detail: statusOf(sent.error) ? sentenceOf(sent.error) : undefined };
          retireAttempt(scope, now.retryKey);
          return { kind: "refused", message: sent.message };
        }
        markAttemptCommitted(scope, now.retryKey, { ids: [sent.result.id] });
      }
      retireAttempt(scope, now.retryKey);
      return { kind: "created" };
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return {
    draft,
    zone,
    today,
    deadline,
    problems,
    changed,
    busy,
    /** A try without an answer: only the same try again, or a new start. */
    lost: !!attempt && !busy,
    locked,
    loadingProject,
    update,
    assign,
    chooseOwner,
    chooseDepartment,
    chooseProject,
    /** For a template: the whole form at once. */
    fill: (next: (old: TaskCreateDraft) => TaskCreateDraft) => {
      if (!locked) setDraft(next);
    },
    create,
    /** Gives the frozen values free. The task of the lost try can be there already, so the page asks first. */
    startAgain: () => clearAttemptScope(business.scope),
    discard: () => {
      keptForms.drop(TASK_FORM);
      setDraft(clean);
    },
  };
}

export type CreateTask = ReturnType<typeof useCreateTask>;
