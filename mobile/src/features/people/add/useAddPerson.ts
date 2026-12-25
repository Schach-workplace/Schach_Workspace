// M11-T13.1: the four steps of a new person: name, access, first tasks, check. The server checks everything first and
// gives the check a number; only that number is applied. The first password lives in the memory of this page alone and
// goes away when it was sent, when the access changes and when the app goes to the back. After a lost answer the same
// request goes out again with the same key, so a person is never added twice.
import { useEffect, useEffectEvent, useState } from "react";
import type { ExecutionProject, TaskTemplateView } from "../../../../../shared/business/types";
import { newPasswordProblem } from "../../../../../shared/auth/password";
import { businessAttemptGeneration } from "../../../businessAttempts";
import {
  emptyOnboarding,
  usePeopleEditorBasis,
  usePeopleMutation,
  usePeopleRead,
  usePeopleResult,
  type OnboardingIntent,
  type OnboardingPreview,
  type OnboardingTask,
  type PeopleContext,
  type PeoplePreset,
  type PeopleResult,
} from "../../../people";
import { capacityValid, membershipForSubmission } from "../../../peopleCapacity";
import { useRamInput } from "../../../ramInput";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useUnsavedForm } from "../../shell/unsavedForm";

export type AddPersonAnswer =
  | { kind: "done"; result?: PeopleResult }
  | { kind: "old" } // somebody changed something: check again
  | { kind: "refused"; error: unknown } // nothing was saved
  | { kind: "lost"; error: unknown } // the same request can go out again
  | null;

const partsOf = (error: unknown) => (error ?? {}) as { status?: unknown; code?: unknown };
/** The operator did not set PEOPLE_CREDENTIAL_RETRY_KEYS_JSON (docs/PEOPLE_ADMINISTRATION.md). */
export const NO_NEW_ACCOUNTS = "credential_retry_unavailable";
const isOld = (error: unknown) => partsOf(error).status === 409 && partsOf(error).code === "version_conflict";
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "");

export function useAddPerson() {
  const w = useWorkspace();
  const context = usePeopleRead<PeopleContext>("/people/context");
  const presets = usePeopleRead<{ items: PeoplePreset[] }>("/people/presets");
  const templates = usePeopleRead<{ templates: TaskTemplateView[] }>("/task-templates");
  const projects = usePeopleRead<{ projects: ExecutionProject[] }>("/projects");
  const [draft, setDraft, retire] = useRamInput<OnboardingIntent>("$people-onboard", "intent", emptyOnboarding);
  const [stage, setStage] = useState(0);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ basis: string; value: OnboardingPreview }>();
  const [done, setDone] = usePeopleResult<PeopleResult>();
  const previewAction = usePeopleMutation("$people-onboard-preview");
  const action = usePeopleMutation(
    "$people-onboard-apply",
    draft.tasks.flatMap((t) => [
      "/task-templates/" + t.templateId,
      ...(t.projectId ? ["/projects/" + t.projectId] : []),
    ]),
  );
  const basis = usePeopleEditorBasis(w.work?.serverBasis ?? w.work?.readBasis);
  const ready = context.ready && w.foreground;
  const identityReady = !!draft.name.trim() && draft.email.includes("@");
  const presented = preview?.basis === basis ? preview.value : undefined;
  const current = ready ? presented : undefined;

  const passwordScope = [businessAttemptGeneration(), basis, w.company, w.session?.user.id].join(":");
  const [capturedPasswordScope, setCapturedPasswordScope] = useState(passwordScope);
  if (capturedPasswordScope !== passwordScope) {
    setCapturedPasswordScope(passwordScope);
    setPassword("");
    setPreview(undefined);
  }
  // Nobody finds the password when the phone is picked up again
  const [wasInFront, setWasInFront] = useState(w.foreground);
  if (wasInFront !== w.foreground) {
    setWasInFront(w.foreground);
    if (!w.foreground) setPassword("");
  }

  const typed = stage < 4 && (!!password || JSON.stringify(draft) !== JSON.stringify(emptyOnboarding()));
  const sent = useUnsavedForm(typed);
  // The preview and the password go with the access above
  const [wasRefused, setWasRefused] = useState(false);
  if (!!context.denied !== wasRefused) {
    setWasRefused(!!context.denied);
    if (context.denied) {
      setStage(0);
      setError("");
    }
  }
  const dropTyped = useEffectEvent(() => {
    retire();
  });
  useEffect(() => {
    if (context.denied) dropTyped();
  }, [context.denied]);

  function choosePreset(id: string) {
    const p = presets.data?.items.find((one) => one.id === id && !one.archived);
    setDraft({
      ...draft,
      presetId: p?.id,
      expectedPresetVersion: p?.version,
      membership: p?.membership ?? draft.membership,
      tasks: p
        ? p.templateIds.map((templateId) => ({
            templateId,
            expectedTemplateVersion: templates.data?.templates.find((t) => t.id === templateId)?.version ?? 0,
            anchorDate: "",
            fields: {},
          }))
        : draft.tasks,
    });
  }
  function toggleTask(template: Pick<TaskTemplateView, "id" | "version">) {
    setDraft({
      ...draft,
      tasks: draft.tasks.some((x) => x.templateId === template.id)
        ? draft.tasks.filter((x) => x.templateId !== template.id)
        : [
            ...draft.tasks,
            { templateId: template.id, expectedTemplateVersion: template.version, anchorDate: "", fields: {} },
          ],
    });
  }
  function updateTask(index: number, patch: Partial<OnboardingTask>) {
    setDraft({ ...draft, tasks: draft.tasks.map((x, i) => (i === index ? { ...x, ...patch } : x)) });
  }

  /** The server checks everything. True: the check is on the page. */
  async function inspect(): Promise<AddPersonAnswer> {
    if (!ready || !identityReady) {
      if (ready) {
        setStage(0);
        setError("Re-enter name and email, then review current access and starting work.");
      }
      return null;
    }
    if (!capacityValid(draft.membership)) return null;
    previewAction.abandon();
    setError("");
    try {
      const value = await previewAction.execute<OnboardingPreview>("/people/onboarding/preview", {
        ...draft,
        membership: membershipForSubmission(draft.membership),
        // The check shows the tasks as they are now, so it asks for the versions of now
        tasks: draft.tasks.map((task) => {
          const template = templates.data?.templates.find(({ id }) => id === task.templateId);
          const project = projects.data?.projects.find(({ id }) => id === task.projectId);
          return {
            ...task,
            ...(template ? { expectedTemplateVersion: template.version } : {}),
            ...(project ? { expectedProjectVersion: project.version } : {}),
          };
        }),
      });
      setPreview({ basis, value });
      setStage(3);
      return { kind: "done" };
    } catch (e) {
      setError(messageOf(e));
      return isOld(e) ? { kind: "old" } : { kind: "refused", error: e };
    }
  }

  /** @param onSaved right after the answer, before the new access starts the page again */
  async function apply(onSaved?: (result: PeopleResult) => void): Promise<AddPersonAnswer> {
    const payload =
      action.attempt?.payload ??
      (current
        ? {
            previewId: current.id,
            expectedPreviewVersion: current.version,
            ...(current.accountMode === "new_account" ? { password } : {}),
          }
        : undefined);
    if (!payload || action.busy) return null;
    const again = !!action.attempt;
    let saved: PeopleResult | undefined;
    setError("");
    try {
      const pending = action.execute<PeopleResult>("/people/onboarding/apply", payload, "POST", (value) => {
        saved = value;
        setPassword("");
        retire(draft);
        sent();
        setDone(value);
        setStage(4);
        onSaved?.(value);
      });
      setPassword("");
      await pending;
    } catch (e) {
      if (!saved) {
        setError(messageOf(e));
        const { status, code } = partsOf(e);
        // The server refused the data, so nothing was saved and there is nothing to repeat. The same is true for the
        // first try on a server that cannot make new accounts
        if (status === 400 || status === 422 || (!again && code === NO_NEW_ACCOUNTS)) {
          action.abandon();
          return { kind: "refused", error: e };
        }
        if (isOld(e)) return { kind: "old" };
        if (status === 401 || status === 403 || status === 404) return { kind: "refused", error: e };
        return { kind: "lost", error: e };
      }
    }
    return { kind: "done", result: saved };
  }

  return {
    context,
    presets,
    templates,
    projects,
    timeZone: w.work?.company.timezone ?? "UTC",
    draft,
    setDraft,
    choosePreset,
    toggleTask,
    updateTask,
    stage,
    setStage,
    password,
    setPassword,
    passwordProblem: newPasswordProblem(password),
    ready,
    identityReady,
    /** The check of the server. `current` only while the access is sure. */
    presented,
    current,
    typed,
    problem: error || action.error || previewAction.error,
    attempt: action.attempt,
    /** Sent, but no answer came. Only the same request can go out again. */
    unknown: action.attempt?.state === "unknown",
    applying: action.busy,
    inspecting: previewAction.busy,
    done,
    inspect,
    apply,
    backToChoices: () => {
      setStage(identityReady ? 2 : 0);
      setPassword("");
      setPreview(undefined);
    },
    /** Forgets the request that has no answer. */
    abandon: () => {
      action.abandon();
      setError("");
    },
    /** Throws everything away that was typed. */
    discard: () => {
      setPassword("");
      setPreview(undefined);
      retire();
      sent();
    },
  };
}

export type AddPerson = ReturnType<typeof useAddPerson>;
