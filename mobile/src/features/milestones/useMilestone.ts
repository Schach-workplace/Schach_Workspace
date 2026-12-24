// M11-T21.1: one milestone with its project, and the four decisions on it: send for review, approve, send back, open
// again. The same rules as in ProjectScreen.tsx, which keeps its own copy until the new project page replaces it.
// The server decides who may do what (canEdit, canSubmit, canReview, canReopen); nothing is guessed here.
import { client } from "../../client";
import { useExecutionGuard, useExecutionMutation, useExecutionRead, type ProjectDetail } from "../../execution";
import { useRamInput } from "../../ramInput";
import { useWorkspace } from "../../Workspace";
import { useKept } from "../projects/useProject";
import { useUnsavedForm } from "../shell/unsavedForm";
import type { WorkTask } from "../shell/workspaceTypes";
import { accessLost, answerLost } from "../tasks/taskErrors";
import type { DatedMilestone, MilestoneTask } from "./milestoneWords";

/** saved, or the words to show. lost: nobody knows, and the page offers to send it again. stale: another company or person. */
export type MilestoneAnswer = { kind: "saved" } | { kind: "lost" } | { kind: "refused"; text: string } | { kind: "stale" };
export type SubmitCheck =
  | { kind: "ready"; tasks: MilestoneTask[] }
  | { kind: "open"; names: string[] }
  | { kind: "failed"; text: string }
  | { kind: "stale" };

const NOT_READ = "We could not check the tasks. Check your internet, then try again.";
const NO_DRAFT = { statements: {} as Record<string, string>, note: "", sendBack: "", reopen: "" };
export type MilestoneWords = typeof NO_DRAFT;

export function useMilestone(id: string) {
  const w = useWorkspace();
  const path = `/project-milestones/${id}`;
  const read = useExecutionRead<{ milestone: DatedMilestone }>(path);
  const live = w.foreground ? w.work : null;
  const scope = live ? [w.company, w.session?.user.id, w.policyEpoch, live.readBasis, id].join(":") : "";
  const milestone = useKept(scope, read.data?.milestone, !!read.denied);
  const projectId = milestone?.projectId ?? "";
  const projectRead = useExecutionRead<ProjectDetail>(`/projects/${projectId}`, !!projectId);
  const detail = useKept(scope && projectId ? `${scope}:${projectId}` : "", projectRead.data, !!projectRead.denied);

  // The typed words stay in the memory of the app: over a failure, and when the page closes. Lost access clears them
  const [words, setWords, retireWords] = useRamInput<MilestoneWords>("$milestone:" + id, "decision", NO_DRAFT);
  const typed = !!(
    words.note.trim() ||
    words.sendBack.trim() ||
    words.reopen.trim() ||
    Object.values(words.statements).some((one) => one.trim())
  );
  const sent = useUnsavedForm(typed);
  const action = useExecutionMutation("milestone-decision:" + id, [path]);
  const guard = useExecutionGuard(path);

  const version = detail?.project.version;
  const basis = { version: milestone?.version, expectedProjectVersion: version };

  async function send(payload: Record<string, unknown>): Promise<MilestoneAnswer> {
    const current = guard();
    let saved = false;
    try {
      await action.execute(`${path}/transition`, payload, "POST", () => {
        saved = true;
        retireWords();
        sent();
      });
    } catch (error) {
      if (!saved) {
        if (!current()) return { kind: "stale" };
        if (answerLost(error)) return { kind: "lost" };
        // The server said no, so nothing was saved: the next try is a new one
        if (typeof (error as { status?: unknown }).status === "number") action.abandon();
        read.retry();
        projectRead.retry();
        return { kind: "refused", text: refusedWords(error) };
      }
    }
    return { kind: "saved" };
  }

  /** The newest version of each task. null: somebody else is signed in now. */
  async function readTasks(ids: readonly string[]) {
    const current = guard();
    const answers = await Promise.allSettled(
      ids.map((one) => client.request<{ task: WorkTask }>(`/companies/${w.company}/tasks/${encodeURIComponent(one)}`)),
    );
    if (!current()) return null;
    const failed = answers.some((one) => one.status === "rejected" && !accessLost(one.reason));
    return {
      failed,
      tasks: answers.flatMap((one): MilestoneTask[] => (one.status === "fulfilled" ? [one.value.task] : [])),
    };
  }

  return {
    milestone,
    detail,
    denied: !!read.denied,
    error: read.error ?? projectRead.error,
    reload: () => {
      read.retry();
      projectRead.retry();
    },
    loading: read.loading,

    words,
    write: (patch: Partial<MilestoneWords>) => setWords((old) => ({ ...old, ...patch })),
    typed,
    forget: () => {
      retireWords();
      sent();
    },

    busy: action.busy,
    /** Sent, but no answer came. Only the same thing can go out again. */
    unknown: !!action.attempt && !action.busy,
    sendAgain: () => send(action.attempt?.payload ?? {}),
    dropAttempt: () => {
      action.abandon();
      read.retry();
    },

    /** Every task must be finished. The versions that were read here go out with the statements. */
    checkTasks: async (): Promise<SubmitCheck> => {
      const ids = milestone?.taskIds ?? [];
      const found = await readTasks(ids);
      if (!found) return { kind: "stale" };
      if (found.failed) return { kind: "failed", text: NOT_READ };
      if (found.tasks.length < ids.length)
        return { kind: "failed", text: "You cannot open every task of this milestone. Ask the owner of the project." };
      const names = found.tasks.filter(({ status }) => status !== "done").map(({ title }) => title);
      return names.length ? { kind: "open", names } : { kind: "ready", tasks: found.tasks };
    },
    submit: (tasks: readonly MilestoneTask[]) =>
      send({
        action: "submit",
        ...basis,
        criteriaVersion: milestone?.criteriaVersion,
        assertions: (milestone?.criteria ?? []).map((one) => ({
          criterionId: one.id,
          statement: (words.statements[one.id] ?? "").trim(),
        })),
        tasks: tasks.map((one) => ({ taskId: one.id, version: one.version })),
      }),
    approve: () =>
      send({
        action: "approve",
        ...basis,
        criteriaVersion: milestone?.criteriaVersion,
        tasks: milestone?.submittedTasks,
        note: words.note.trim(),
      }),
    sendBack: (reason: string) =>
      send({
        action: "request_changes",
        ...basis,
        criteriaVersion: milestone?.criteriaVersion,
        tasks: milestone?.submittedTasks,
        reason,
      }),
    reopen: (reason: string) => send({ action: "reopen", ...basis, reason }),
    /** For "Show what changed". null: it could not be read. */
    readSubmitted: async () => {
      const found = await readTasks((milestone?.submittedTasks ?? []).map(({ taskId }) => taskId));
      return found && !found.failed ? found.tasks : null;
    },
  };
}

function refusedWords(error: unknown): string {
  if ((error as { code?: unknown }).code === "version_conflict")
    return "Somebody changed this milestone or its project. Look at it again, then try again.";
  if (accessLost(error)) return "You cannot do this any more. Ask the owner of the project.";
  return (error instanceof Error && error.message.trim()) || "Nothing was saved. Try again in a moment.";
}

export type MilestoneDecisions = ReturnType<typeof useMilestone>;
