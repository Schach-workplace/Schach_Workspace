// M11-T14.1: the presets of the company: ready access and first tasks for new people. The words of a form stay in the
// memory of the app with the version they started from. After a lost answer only the same data can go out again.
import { useEffect, useEffectEvent, useState } from "react";
import { entityRecoveryError } from "../../../../../shared/business/recoveryCopy";
import type { TaskTemplateView } from "../../../../../shared/business/types";
import {
  emptyMembership,
  usePeopleMutation,
  usePeopleRead,
  type PeopleContext,
  type PeoplePreset,
} from "../../../people";
import { capacityValid, membershipForSubmission } from "../../../peopleCapacity";
import { useRamInput } from "../../../ramInput";
import { useUnsavedForm } from "../../shell/unsavedForm";

export const blankPreset = (): PeoplePreset => ({
  id: "",
  version: 1,
  name: "",
  description: "",
  archived: false,
  membership: emptyMembership(),
  templateIds: [],
});

export type PresetAnswer =
  | { kind: "saved" }
  | { kind: "changed" } // somebody else saved it meanwhile
  | { kind: "refused"; error: unknown } // nothing was saved
  | { kind: "lost"; error: unknown } // the same data can go out again
  | null;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function usePresets() {
  const context = usePeopleRead<PeopleContext>("/people/context");
  const list = usePeopleRead<{ items: PeoplePreset[] }>("/people/presets");
  const templates = usePeopleRead<{ templates: TaskTemplateView[] }>("/task-templates");
  const [draft, setDraft, retire] = useRamInput<PeoplePreset>("$people-preset", "draft", blankPreset);
  const [opened, setOpened] = useState(blankPreset);
  const action = usePeopleMutation("$people-preset");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const ready = context.ready && list.ready;
  const typed = ![blankPreset(), opened, list.data?.items.find((p) => p.id === draft.id)].some((p) => same(p, draft));
  const sent = useUnsavedForm(typed);
  // The selected preset was copied into the form
  const refused = !!(context.denied || list.denied);
  const [wasRefused, setWasRefused] = useState(false);
  if (refused !== wasRefused) {
    setWasRefused(refused);
    if (refused) {
      setOpened(blankPreset());
      setSaved(false);
      setError("");
    }
  }
  const dropDraft = useEffectEvent(() => {
    action.abandon();
    retire();
  });
  useEffect(() => {
    if (refused) dropDraft();
  }, [refused]);

  /** Without a preset: a new one. */
  function load(p?: PeoplePreset) {
    action.abandon();
    const next = p ? { ...p } : blankPreset();
    setOpened(next);
    setDraft(next);
    setSaved(false);
    setError("");
  }

  async function save(change: Partial<PeoplePreset> = {}): Promise<PresetAnswer> {
    const { attempt } = action;
    const next = { ...draft, ...change };
    if (action.busy || (!attempt && !capacityValid(next.membership))) return null;
    let done = false;
    setError("");
    try {
      await action.execute(
        attempt?.target?.path ?? "/people/presets" + (next.id ? "/" + next.id : ""),
        attempt?.payload ?? {
          name: next.name,
          description: next.description,
          membership: membershipForSubmission(next.membership),
          templateIds: next.templateIds,
          archived: next.archived,
          ...(next.id ? { expectedVersion: next.version } : {}),
        },
        attempt?.target?.method ?? (next.id ? "PATCH" : "POST"),
        () => {
          done = true;
          retire(draft);
          sent();
          setSaved(true);
        },
      );
      list.retry();
    } catch (e) {
      if (!done) {
        setError(entityRecoveryError(e, "preset"));
        const { status, code } = (e ?? {}) as { status?: unknown; code?: unknown };
        if (status === 409 && code === "version_conflict") return { kind: "changed" };
        if ([401, 403, 404].includes(Number(status))) return { kind: "refused", error: e };
        // The server refused the data, so nothing was saved and every field can be changed again
        if (status === 400 || status === 422) {
          action.abandon();
          return { kind: "refused", error: e };
        }
        return { kind: "lost", error: e };
      }
    }
    return { kind: "saved" };
  }

  return {
    context,
    list,
    templates,
    /** The first tasks that a preset can have. */
    taskTemplates: templates.ready
      ? (templates.data?.templates ?? []).filter((t) => t.kind === "task" && !t.archived)
      : [],
    draft,
    setDraft,
    typed,
    ready,
    refused,
    saved,
    attempt: action.attempt,
    busy: action.busy,
    problem: error || action.error,
    load,
    save,
    /** Forgets the request that has no answer. */
    abandon: () => {
      action.abandon();
      setError("");
    },
    /** Throws the typed words away. */
    discard: () => {
      action.abandon();
      retire();
      sent();
      setOpened(blankPreset());
    },
  };
}

export type Presets = ReturnType<typeof usePresets>;
