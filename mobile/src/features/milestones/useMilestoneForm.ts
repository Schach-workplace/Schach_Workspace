// M11-T21.4: the typed values of a new or changed milestone, what is missing, and sending it. The words stay in the
// memory of the app with the version they started from. After a lost answer the same data and key go out again.
import { businessKey } from "../../businessAttempts";
import { useExecutionMutation, type ProjectDetail } from "../../execution";
import { useRamInput } from "../../ramInput";
import { useUnsavedForm } from "../shell/unsavedForm";
import type { WorkData } from "../shell/workspaceTypes";
import { accessLost, answerLost, isConflict } from "../tasks/taskErrors";
import { deadlineValue, readDeadline, sameDeadline, type DeadlineValue } from "./deadline";
import type { DatedMilestone } from "./milestoneWords";

export const MILESTONE_MOST = { title: 240, description: 8000, line: 500, lines: 100, tasks: 100, reason: 4000 } as const;

export type MilestoneLine = { id: string; text: string };
export type MilestoneFields = {
  title: string;
  description: string;
  lines: MilestoneLine[];
  taskIds: string[];
  ownerId: string;
  reviewerId: string;
  deadline: DeadlineValue;
  dateReason: string;
};
export type MilestonePlace = "title" | "lines" | "tasks" | "owner" | "reviewer" | "deadline" | "dateReason";
export type MilestoneProblem = { place: MilestonePlace; note: string; text: string };
/** Why the server refused it. null: saved, or nobody knows yet. */
export type MilestoneNotSaved = string | null;

export type MilestoneFormInput = {
  project: ProjectDetail;
  /** The newest version that was read. Without it: a new milestone. */
  milestone?: DatedMilestone;
  work: WorkData;
};

const FIRST_LINE = "line-1";

function fieldsOf(milestone: DatedMilestone | undefined, work: WorkData): MilestoneFields {
  const zone = work.company.timezone || "Asia/Kolkata";
  return {
    title: milestone?.title ?? "",
    description: milestone?.description ?? "",
    lines: milestone?.criteria.map(({ id, text }) => ({ id, text })) ?? [{ id: FIRST_LINE, text: "" }],
    taskIds: milestone?.taskIds ?? [],
    ownerId: milestone?.ownerId ?? work.me.id,
    reviewerId: milestone?.reviewerId ?? "",
    deadline: deadlineValue(milestone ?? {}, zone),
    dateReason: "",
  };
}

export function useMilestoneForm({ project, milestone, work }: MilestoneFormInput) {
  const projectId = project.project.id;
  // Lost access to the project or the milestone clears this name (execution.ts)
  const form = "$milestone:" + (milestone?.id ?? projectId);
  // null: nothing is typed, so the form shows the newest version
  const [typed, setTyped, retire] = useRamInput<{ version: number; fields: MilestoneFields } | null>(form, "form", null);
  const fields = typed?.fields ?? fieldsOf(milestone, work);
  const sent = useUnsavedForm(!!typed);
  const action = useExecutionMutation("milestone-save:" + (milestone?.id ?? projectId), [
    `/projects/${projectId}`,
    ...(milestone ? [`/project-milestones/${milestone.id}`] : []),
  ]);
  const locked = action.busy || !!action.attempt;

  const read = readDeadline(fields.deadline);
  const dateMoved = !!milestone && !!read.deadline && !sameDeadline(read.deadline, milestone);
  /** On a saved milestone only somebody who may change the project can choose other people. */
  const people = !milestone || project.canEdit;

  const problems: MilestoneProblem[] = [];
  const add = (place: MilestonePlace, note: string, text: string) => problems.push({ place, note, text });
  if (!fields.title.trim()) add("title", "Title is missing", "Give the milestone a title.");
  if (!fields.lines.some(({ text }) => text.trim()))
    add("lines", "What must be true is missing", "Write at least one thing that must be true.");
  if (!fields.taskIds.length) add("tasks", "Tasks are missing", "Choose at least one task.");
  else if (fields.taskIds.length > MILESTONE_MOST.tasks)
    add("tasks", "Too many tasks", `Choose at most ${MILESTONE_MOST.tasks} tasks. You have ${fields.taskIds.length}.`);
  if (people && !fields.ownerId) add("owner", "Owner is missing", "Choose who is responsible.");
  if (people && !fields.reviewerId) add("reviewer", "Reviewer is missing", "Choose who checks the milestone.");
  if (read.problem)
    add("deadline", read.problem.place === "date" ? "End date is missing" : "Time is missing", read.problem.text);
  if (dateMoved && !fields.dateReason.trim())
    add("dateReason", "Reason is missing", "Write why the end date changes.");

  const set = (patch: Partial<MilestoneFields>) => {
    if (locked) return;
    setTyped((old) => ({
      version: old?.version ?? milestone?.version ?? 0,
      fields: { ...(old?.fields ?? fields), ...patch },
    }));
  };

  /** @param onSaved saved by the server. It comes before the rest of the app reads again. */
  async function save(onSaved: (id: string) => void): Promise<MilestoneNotSaved> {
    if (action.busy) return null;
    if (!action.attempt && problems.length) return null;
    const payload = action.attempt?.payload ?? {
      expectedProjectVersion: project.project.version,
      ...(milestone ? { version: typed?.version ?? milestone.version } : {}),
      ...(people ? { ownerId: fields.ownerId, reviewerId: fields.reviewerId } : {}),
      title: fields.title.trim(),
      description: fields.description.trim(),
      criteria: fields.lines.flatMap(({ id, text }) =>
        text.trim() ? [{ id: id === FIRST_LINE ? businessKey() : id, text: text.trim() }] : [],
      ),
      taskIds: fields.taskIds,
      ...read.deadline,
      ...(milestone ? { deadlineChangeReason: dateMoved ? fields.dateReason.trim() : "" } : {}),
    };
    let saved = false;
    try {
      await action.execute<{ id: string }>(
        milestone ? `/project-milestones/${milestone.id}` : `/projects/${projectId}/milestones`,
        payload,
        milestone ? "PATCH" : "POST",
        ({ id }) => {
          saved = true;
          retire();
          sent();
          onSaved(id || milestone?.id || "");
        },
      );
    } catch (error) {
      // After a lost answer the page itself says it (unknown)
      if (saved || answerLost(error)) return null;
      // The server said no, so nothing was saved: every field can be changed again
      if (typeof (error as { status?: unknown }).status === "number") action.abandon();
      return refusedWords(error);
    }
    return null;
  }

  return {
    fields,
    read,
    dateMoved,
    people,
    problems,
    typed: !!typed,
    locked,
    busy: action.busy,
    /** Sent, but no answer came. Only the same data can go out again. */
    unknown: !!action.attempt && !action.busy,
    /** Somebody else saved it while this person was typing. */
    changed: !locked && !!typed && !!milestone && typed.version !== milestone.version,
    set,
    setDeadline: (patch: Partial<DeadlineValue>) => set({ deadline: { ...fields.deadline, ...patch } }),
    setLine: (id: string, text: string) =>
      set({ lines: fields.lines.map((line) => (line.id === id ? { id, text } : line)) }),
    addLine: () => set({ lines: [...fields.lines, { id: businessKey(), text: "" }] }),
    removeLine: (id: string) => set({ lines: fields.lines.filter((line) => line.id !== id) }),
    save,
    /** Keeps the typed text and puts it on the newest version. */
    goOn: () => {
      if (milestone) setTyped({ version: milestone.version, fields });
    },
    discard: () => {
      action.abandon();
      retire();
      sent();
    },
  };
}

function refusedWords(error: unknown): string {
  if (isConflict(error)) return "Somebody changed this milestone or its project. Your text is kept. Look at it, then save again.";
  if (accessLost(error)) return "You cannot change this milestone any more. Ask the owner of the project.";
  return (error instanceof Error && error.message.trim()) || "Nothing was saved. Try again in a moment.";
}

export type MilestoneForm = ReturnType<typeof useMilestoneForm>;
