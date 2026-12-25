// M11-T20.1: the typed values of a new project, who and what can be chosen, and sending it. ProjectFormScreen.tsx uses
// it, and the old form in ExecutionControls.tsx until that file goes. After a lost answer the same data goes out again
// with the same key, so there are never two projects.
// M11-T22.3: useProjectSettings is the same for a project that is there, moved out of ProjectScreen.tsx.
import { useState } from "react";
import { clearConversationDrafts } from "../../conversationDrafts";
import {
  useAuthoredRetirement,
  useExecutionBasis,
  useExecutionMutation,
  type ExecutionProject,
} from "../../execution";
import { useRamInput } from "../../ramInput";
import { canAdmin, ownsScope } from "../../taskCollaboration";
// Not from features/shell: the old sheet and its tests use this hook too
import { useWorkspace } from "../shell/WorkspaceProvider";
import { useUnsavedForm } from "../shell/unsavedForm";
import type { WorkData } from "../shell/workspaceTypes";
import { isConflict, sentenceOf, statusOf } from "../tasks/taskErrors";
import type { DatedProject } from "./useProject";

export interface ProjectDraft {
  name: string;
  description: string;
  ownerId: string;
  memberIds: string[];
  departmentId: string;
  dueDate: string;
  color: string;
  status: string;
  taskOwnerPolicy: string;
  defaultTaskOwnerId: string;
  defaultReviewerId: string;
  defaultRequiresApproval: boolean;
}

/** What the page shows, for a new project and for a change. The colour has no field on the phone (G-PROJ-C11). */
export type ProjectFields = Omit<ProjectDraft, "color"> & {
  startDate?: string; // absent: a new project, or a server that has no start date
};

/** The longest texts and the biggest team that the server takes. */
export const PROJECT_MOST = { name: 160, description: 8000, team: 100 } as const;

/** Nobody reviews the own work: this person cannot be the reviewer. The same rule as in the server. */
export const ownWorkerOf = (fields: Pick<ProjectFields, "taskOwnerPolicy" | "defaultTaskOwnerId" | "ownerId">) =>
  fields.taskOwnerPolicy === "fixed" ? fields.defaultTaskOwnerId : fields.ownerId;

/** Why it is not saved. null: it is saved. lost: nobody knows. */
export type ProjectNotSaved = null | { kind: "lost" | "conflict" } | { kind: "refused"; text: string };

function notSaved(error: unknown): ProjectNotSaved {
  if (isConflict(error)) return { kind: "conflict" };
  const status = statusOf(error);
  return status && status < 500 ? { kind: "refused", text: sentenceOf(error) } : { kind: "lost" };
}

const emptyDraft = (work: WorkData): ProjectDraft => ({
  name: "",
  description: "",
  ownerId: work.me.id,
  memberIds: [],
  departmentId: work.me.departmentId ?? "",
  dueDate: "",
  color: "#F97316", // data of the project, as the website gives it. check-ui-ok
  status: "active",
  taskOwnerPolicy: "actor",
  defaultTaskOwnerId: "",
  defaultReviewerId: "",
  defaultRequiresApproval: false,
});

/** Only while the access is sure: `work` is the data of the open company. */
export function useProjectForm(work: WorkData, onCreated?: (id: string) => void) {
  const baseline = emptyDraft(work);
  const [draft, setDraft, retire] = useRamInput("$project-new", "form", baseline);
  const typed = JSON.stringify(draft) !== JSON.stringify(baseline);
  const sent = useUnsavedForm(typed);
  const action = useExecutionMutation("project-create");
  // While the result is unknown, only the same data may go out again
  const locked = action.busy || !!action.attempt;
  const isHead = work.me.role === "head";
  const fixedOwner = draft.taskOwnerPolicy === "fixed";

  const valid =
    !!draft.name.trim() &&
    draft.name.trim().length <= 160 &&
    draft.description.length <= 8000 &&
    !!draft.ownerId &&
    (!isHead || !!draft.departmentId) &&
    /^#[0-9a-fA-F]{6}$/.test(draft.color) &&
    (!fixedOwner || !!draft.defaultTaskOwnerId) &&
    (!draft.defaultRequiresApproval || !!draft.defaultReviewerId);

  /** @param onCommitted the server has it. It comes before the rest of the app reads again. */
  async function submit(onCommitted?: (id: string) => void): Promise<ProjectNotSaved> {
    let saved = false;
    try {
      const result = await action.execute<{ id: string }>(
        "/projects",
        { ...draft, name: draft.name.trim(), defaultTaskOwnerId: fixedOwner ? draft.defaultTaskOwnerId : "" },
        "POST",
        ({ id }) => {
          saved = true;
          sent();
          retire(draft);
          onCommitted?.(id);
        },
      );
      onCreated?.(result.id);
    } catch (error) {
      // `action` has the words and, after a lost answer, the attempt
      return saved ? null : notSaved(error);
    }
    return null;
  }

  return {
    draft,
    /** Something is typed and not sent. */
    typed,
    /** Throws the typed values away. */
    discard: () => {
      action.abandon();
      retire(draft);
      sent();
    },
    set: (values: Partial<ProjectDraft>) => {
      if (!locked) setDraft((old) => ({ ...old, ...values }));
    },
    valid,
    locked,
    /** busy, error, attempt (the result is unknown) and abandon. */
    action,
    submit,
    people: work.people.filter((person) => ownsScope(work, person.id)),
    departments: work.departments.filter(({ id }) => canAdmin(work) || id === work.me.departmentId),
    departmentRequired: isHead,
    independentOf: ownWorkerOf(draft),
  };
}

const detailsOf = (project: DatedProject) => ({
  name: project.name,
  description: project.description,
  ownerId: project.ownerId,
  departmentId: project.departmentId,
  dueDate: project.dueDate,
  color: project.color,
  status: project.status,
});
/** Everything that the form can change, to compare it. */
const valuesOf = (project: DatedProject) =>
  JSON.stringify([
    project.taskOwnerPolicy, project.defaultTaskOwnerId, project.defaultReviewerId, project.defaultRequiresApproval,
    project.memberIds ?? [], project.startDate ?? "", detailsOf(project),
  ]);

/**
 * The settings of a project. A change goes out with the version that the person saw, so nobody overwrites the
 * change of somebody else.
 *
 * @param onReload after loadNewest(): build the form new, with a new key. It then starts with the new values.
 */
export function useProjectSettings(
  project: DatedProject,
  { onSaved, onReload }: { onSaved?: () => void; onReload: () => void },
) {
  const w = useWorkspace();
  const form = "$project:" + project.id;
  const { basis: version, freeze } = useExecutionBasis(form, project.version);
  const [opened] = useState(project); // what the fields started with, also after the project was read again
  const savedStart = project.startDate ?? "";
  const [policy, setPolicy] = useRamInput(form, "policy", project.taskOwnerPolicy);
  const [owner, setOwner] = useRamInput(form, "owner", project.defaultTaskOwnerId);
  const [reviewer, setReviewer] = useRamInput(form, "reviewer", project.defaultReviewerId);
  const [required, setRequired] = useRamInput(form, "required", project.defaultRequiresApproval);
  const [memberIds, setMemberIds] = useRamInput(form, "memberIds", project.memberIds ?? []);
  const [startDate, setStartDate] = useRamInput(form, "startDate", savedStart);
  const [details, setDetails] = useRamInput(form, "details", detailsOf(project));
  const values = JSON.stringify([policy, owner, reviewer, required, memberIds, startDate, details]);
  const changed = values !== valuesOf(opened);
  const sent = useUnsavedForm(changed);
  const retire = useAuthoredRetirement(form);
  const action = useExecutionMutation("project-defaults:" + project.id);
  const locked = action.busy || !!action.attempt;
  const clear = () => clearConversationDrafts(w.company, w.session?.user.id ?? "", form);
  /** The first change keeps the version that the person saw. */
  const typed = <T,>(set: (value: T) => void) => (value: T) => {
    if (locked) return;
    freeze();
    set(value);
  };

  const valid =
    !!details.name.trim() &&
    details.name.trim().length <= 160 &&
    details.description.length <= 8000 &&
    !!details.ownerId &&
    /^#[0-9a-f]{6}$/i.test(details.color);

  const fields: ProjectFields = {
    name: details.name,
    description: details.description,
    ownerId: details.ownerId,
    departmentId: details.departmentId,
    dueDate: details.dueDate,
    status: details.status,
    startDate: project.startDate === undefined ? undefined : startDate,
    memberIds,
    taskOwnerPolicy: policy,
    defaultTaskOwnerId: owner,
    defaultReviewerId: reviewer,
    defaultRequiresApproval: required,
  };
  /** Changes some fields of the page at once. */
  function set(patch: Partial<ProjectFields>) {
    if (locked) return;
    freeze();
    const {
      startDate: start, memberIds: team, taskOwnerPolicy, defaultTaskOwnerId, defaultReviewerId, defaultRequiresApproval,
      ...rest
    } = patch;
    if (Object.keys(rest).length) setDetails((old) => ({ ...old, ...(rest as Partial<typeof details>) }));
    if (start !== undefined) setStartDate(start);
    if (team) setMemberIds(team);
    if (taskOwnerPolicy) setPolicy(taskOwnerPolicy as ExecutionProject["taskOwnerPolicy"]);
    if (defaultTaskOwnerId !== undefined) setOwner(defaultTaskOwnerId);
    if (defaultReviewerId !== undefined) setReviewer(defaultReviewerId);
    if (defaultRequiresApproval !== undefined) setRequired(defaultRequiresApproval);
  }

  /** @param onCommitted the server has it. It comes before the rest of the app reads again. */
  async function submit(onCommitted?: () => void): Promise<ProjectNotSaved> {
    let saved = false;
    try {
      await action.execute(
        `/projects/${project.id}`,
        {
          ...details,
          memberIds,
          version,
          taskOwnerPolicy: policy,
          defaultTaskOwnerId: owner,
          defaultReviewerId: reviewer,
          defaultRequiresApproval: required,
          // Only a changed one: an older server does not know it
          ...(startDate === savedStart ? {} : { startDate }),
        },
        "PATCH",
        () => {
          saved = true;
          sent();
          retire({ policy, owner, reviewer, required, memberIds, startDate, details, expectedBasis: version });
          onCommitted?.();
        },
      );
      onSaved?.();
    } catch (error) {
      // `action` has the words
      return saved ? null : notSaved(error);
    }
    return null;
  }

  return {
    fields,
    set,
    /** Something is typed and not sent. */
    typed: changed,
    /** The project has all of it already, for example after an answer that was lost. */
    alreadySaved: values === valuesOf(project),
    /** Throws the typed values away, before the page closes. */
    discard: () => {
      clear();
      sent();
    },
    details,
    changeDetails: typed((patch: Partial<typeof details>) => setDetails((old) => ({ ...old, ...patch }))),
    /** undefined: the server has no start date for projects. */
    startDate: project.startDate === undefined ? undefined : startDate,
    setStartDate: typed(setStartDate),
    memberIds,
    setMemberIds: typed(setMemberIds),
    policy,
    setPolicy: typed(setPolicy),
    owner,
    setOwner: typed(setOwner),
    reviewer,
    setReviewer: typed(setReviewer),
    required,
    setRequired: typed(setRequired),
    independentOf: ownWorkerOf(fields),
    valid,
    locked,
    action,
    submit,
    /** Somebody else changed the project after this form was opened. What is typed stays until loadNewest(). */
    conflict: !action.busy && project.version !== version,
    loadNewest: () => {
      clear();
      onReload();
    },
  };
}
