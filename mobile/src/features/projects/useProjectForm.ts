// M11-T20.1: the typed values of a new project, who and what can be chosen, and sending it. Moved out of
// ExecutionControls.tsx. The old form uses it until ProjectForm is drawn. After a lost answer the same data goes out
// again with the same key, so there are never two projects.
// M11-T22.3: useProjectSettings is the same for a project that is there, moved out of ProjectScreen.tsx.
import { clearConversationDrafts } from "../../conversationDrafts";
import { useAuthoredRetirement, useExecutionBasis, useExecutionMutation } from "../../execution";
import { useRamInput } from "../../ramInput";
import { canAdmin, ownsScope } from "../../taskCollaboration";
// Not from features/shell: the old sheet and its tests use this hook too
import { useWorkspace } from "../../Workspace";
import { useUnsavedForm } from "../shell/unsavedForm";
import type { WorkData } from "../shell/workspaceTypes";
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

const emptyDraft = (work: WorkData): ProjectDraft => ({
  name: "",
  description: "",
  ownerId: work.me.id,
  memberIds: [],
  departmentId: work.me.departmentId ?? "",
  dueDate: "",
  color: "#F97316",
  status: "active",
  taskOwnerPolicy: "actor",
  defaultTaskOwnerId: "",
  defaultReviewerId: "",
  defaultRequiresApproval: false,
});

/** Only while the access is sure: `work` is the data of the open company. */
export function useProjectForm(work: WorkData, onCreated: (id: string) => void) {
  const baseline = emptyDraft(work);
  const [draft, setDraft, retire] = useRamInput("$project-new", "form", baseline);
  const sent = useUnsavedForm(JSON.stringify(draft) !== JSON.stringify(baseline));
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

  async function submit() {
    try {
      const result = await action.execute<{ id: string }>(
        "/projects",
        { ...draft, name: draft.name.trim(), defaultTaskOwnerId: fixedOwner ? draft.defaultTaskOwnerId : "" },
        "POST",
        () => {
          sent();
          retire(draft);
        },
      );
      onCreated(result.id);
    } catch {
      // `action` has the words and, after a lost answer, the attempt
    }
  }

  return {
    draft,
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
    /** Nobody reviews the own work: this person cannot be the reviewer. */
    independentOf: fixedOwner ? draft.defaultTaskOwnerId : draft.ownerId,
  };
}

/**
 * The settings of a project. A change goes out with the version that the person saw, so nobody overwrites the
 * change of somebody else.
 *
 * @param onReload after loadNewest(): build the form new, with a new key. It then starts with the new values.
 */
export function useProjectSettings(
  project: DatedProject,
  { onSaved, onReload }: { onSaved: () => void; onReload: () => void },
) {
  const w = useWorkspace();
  const form = "$project:" + project.id;
  const { basis: version, freeze } = useExecutionBasis(form, project.version);
  const savedDetails = {
    name: project.name,
    description: project.description,
    ownerId: project.ownerId,
    departmentId: project.departmentId,
    dueDate: project.dueDate,
    color: project.color,
    status: project.status,
  };
  const savedStart = project.startDate ?? "";
  const [policy, setPolicy] = useRamInput(form, "policy", project.taskOwnerPolicy);
  const [owner, setOwner] = useRamInput(form, "owner", project.defaultTaskOwnerId);
  const [reviewer, setReviewer] = useRamInput(form, "reviewer", project.defaultReviewerId);
  const [required, setRequired] = useRamInput(form, "required", project.defaultRequiresApproval);
  const [memberIds, setMemberIds] = useRamInput(form, "memberIds", project.memberIds ?? []);
  const [startDate, setStartDate] = useRamInput(form, "startDate", savedStart);
  const [details, setDetails] = useRamInput(form, "details", savedDetails);
  const sent = useUnsavedForm(
    JSON.stringify([policy, owner, reviewer, required, memberIds, startDate, details]) !==
      JSON.stringify([
        project.taskOwnerPolicy, project.defaultTaskOwnerId, project.defaultReviewerId,
        project.defaultRequiresApproval, project.memberIds ?? [], savedStart, savedDetails,
      ]),
  );
  const retire = useAuthoredRetirement(form);
  const action = useExecutionMutation("project-defaults:" + project.id);
  const locked = action.busy || !!action.attempt;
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

  async function submit() {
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
          sent();
          retire({ policy, owner, reviewer, required, memberIds, startDate, details, expectedBasis: version });
        },
      );
      onSaved();
    } catch {
      // `action` has the words
    }
  }

  return {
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
    /** Nobody reviews the own work: this person cannot be the reviewer. */
    independentOf:
      policy === "fixed" ? owner : policy === "project_owner" ? details.ownerId : (w.session?.user.id ?? ""),
    valid,
    locked,
    action,
    submit,
    /** Somebody else changed the project after this form was opened. What is typed stays until loadNewest(). */
    conflict: !action.busy && project.version !== version,
    loadNewest: () => {
      clearConversationDrafts(w.company, w.session?.user.id ?? "", form);
      onReload();
    },
  };
}
