// M11-T17.1: a person leaves the company. The server lists the open work, checks who takes it over, and only then ends
// the access. A lost answer keeps the exact request, so nothing happens twice.
import { useEffect, useEffectEvent, useState } from "react";
import {
  usePeopleEditorBasis,
  usePeopleMutation,
  usePeopleResult,
  type DepartureItem,
  type DeparturePreview,
  type DepartureReplacement,
  type PeopleResult,
} from "../../../people";
import { useRamInput } from "../../../ramInput";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { isRefused, notAvailableText } from "../../shell/accessRule";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { saidNo } from "../access/accessRules";
import { usePeopleContext } from "../access/usePeopleContext";

export type DepartureDraft = { reason: string; replacements: DepartureReplacement[] };

const isFor = (item: Pick<DepartureItem, "kind" | "sourceId">) => (r: DepartureReplacement) =>
  r.kind === item.kind && r.sourceId === item.sourceId;

export function useDeparture(userId: string) {
  const w = useWorkspace();
  const context = usePeopleContext();
  const [draft, setDraft, retire] = useRamInput<DepartureDraft>("$people-departure:" + userId, "draft", () => ({
    reason: "",
    replacements: [],
  }));
  const [view, setView] = usePeopleResult<{ basis: string; value: DeparturePreview }>();
  const [confirmed, setConfirmed] = useState(false);
  const [stage, setStage] = useState(0); // a place in departureStages
  const [done, setDone] = usePeopleResult<PeopleResult>();
  const [error, setError] = useState("");
  const action = usePeopleMutation(
    "$people-departure-apply:" + userId,
    (view?.value.liveItems ?? []).flatMap((i) =>
      i.kind.startsWith("task_")
        ? ["/tasks/" + i.sourceId]
        : i.kind.startsWith("milestone_")
          ? ["/project-milestones/" + i.sourceId]
          : i.kind === "project_owner"
            ? ["/projects/" + i.sourceId]
            : i.kind === "goal_owner"
              ? ["/goals/" + i.sourceId]
              : [],
    ),
  );
  const previewAction = usePeopleMutation("$people-departure-preview:" + userId);
  const basis = usePeopleEditorBasis(w.work?.serverBasis ?? w.work?.readBasis);
  const ready = context.ready && w.foreground;
  const presented = view?.basis === basis ? view.value : undefined;
  const current = ready ? presented : undefined;
  const typed = !!draft.reason || draft.replacements.length > 0;
  const sent = useUnsavedForm(typed);
  // The inspected responsibilities go by themselves (usePeopleResult)
  const [wasRefused, setWasRefused] = useState(false);
  if (context.denied !== wasRefused) {
    setWasRefused(context.denied);
    if (context.denied) {
      setConfirmed(false);
      setStage(0);
      setError("");
    }
  }
  const dropDraft = useEffectEvent(() => {
    retire();
  });
  useEffect(() => {
    if (context.denied) dropDraft();
  }, [context.denied]);

  /** @param empty without the chosen persons: the open work as it is now */
  async function preview(empty = false) {
    setError("");
    previewAction.abandon();
    try {
      const value = await previewAction.execute<DeparturePreview>("/people/" + userId + "/departure/preview", {
        reason: draft.reason,
        replacements: empty ? [] : draft.replacements,
      });
      setView({ basis, value });
      setStage(value.readyToApply ? 2 : 1);
      // A choice for work that is gone or changed would block every next check
      if (empty) {
        const fits = draft.replacements.filter((r) =>
          value.liveItems.some(
            (item) =>
              isFor(item)(r) &&
              item.version === r.expectedVersion &&
              (!r.newUserId || item.candidates.some(({ id }) => id === r.newUserId)),
          ),
        );
        if (fits.length < draft.replacements.length) setDraft({ ...draft, replacements: fits });
      }
    } catch (e) {
      if (isRefused(e)) {
        setView(undefined);
        setConfirmed(false);
        setStage(0);
      }
      setError(isRefused(e) ? notAvailableText : (e as Error).message);
    }
  }

  /** @param onDone the person has left, before the lists are read again */
  async function apply(onDone?: () => void) {
    const payload =
      action.attempt?.payload ??
      (current?.readyToApply
        ? { previewId: current.id, expectedPreviewVersion: current.version, confirmCompanyDeparture: true }
        : undefined);
    if (!payload) return;
    setError("");
    try {
      await action.execute<PeopleResult>("/people/" + userId + "/departure/apply", payload, "POST", (r) => {
        retire(draft);
        sent();
        setDone(r);
        onDone?.();
      });
    } catch (e) {
      if (saidNo(e)) action.abandon();
      setError((e as Error).message);
    }
  }

  function change(replacements: DepartureReplacement[]) {
    setDraft({ ...draft, replacements });
    setStage(1); // it must be checked again
  }

  return {
    context,
    ready,
    draft,
    setReason: (reason: string) => {
      setView(undefined);
      setDraft({ ...draft, reason });
    },
    /** The open work, also for a moment while the access is checked again. Then nothing can be sent. */
    presented,
    stage,
    setStage,
    choiceOf: (item: DepartureItem) => draft.replacements.find(isFor(item)),
    /** @param newUserId empty: nobody, only where the server allows it */
    choose: (item: DepartureItem, newUserId: string) =>
      change([
        ...draft.replacements.filter((r) => !isFor(item)(r)),
        {
          kind: item.kind,
          sourceId: item.sourceId,
          expectedVersion: item.version,
          action: newUserId ? "transfer" : "clear_reporting_manager",
          newUserId,
        },
      ]),
    chooseRoute: (item: DepartureItem, action: DepartureReplacement["action"]) =>
      change(draft.replacements.map((r) => (isFor(item)(r) ? { ...r, action } : r))),
    preview,
    checking: previewAction.busy,
    /** The server checked exactly these choices, and nothing blocks. */
    canFinish: !!current?.readyToApply && stage >= 2,
    confirmed,
    setConfirmed,
    apply,
    finishing: action.busy,
    /** The answer was lost: the person may have left already. The same request can be sent again. */
    unknown: action.attempt?.state === "unknown",
    abandon: () => {
      action.abandon();
      setError("");
    },
    done,
    error: error || action.error || previewAction.error,
    typed,
    /** Throws the choices away. */
    discard: () => {
      retire();
      sent();
      setView(undefined);
      setStage(0);
      setError("");
    },
  };
}
export type DepartureState = ReturnType<typeof useDeparture>;
