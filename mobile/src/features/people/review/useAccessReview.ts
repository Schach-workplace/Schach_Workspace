// M11-T16.1: the review of who may use the company. Everybody gets a decision, also who is hidden by the search. The
// check gives a summary; only Finish changes something. A lost answer keeps the exact request, so nothing happens twice.
import { useEffect, useEffectEvent, useState } from "react";
import {
  initialDecisions,
  usePeopleEditorBasis,
  usePeopleMutation,
  usePeopleRead,
  usePeopleResult,
  usePeopleRowIDs,
  type AccessReviewView,
  type PeoplePerson,
  type ReviewDecision,
} from "../../../people";
import { capacityValid, membershipForSubmission } from "../../../peopleCapacity";
import { useRamInput } from "../../../ramInput";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { saidNo } from "../access/accessRules";
import { usePeopleContext } from "../access/usePeopleContext";

export type ReviewAction = ReviewDecision["action"];
export type ReviewDraft = {
  reason: string;
  decisions: ReviewDecision[];
  /** The people without a decision. Their entry in `decisions` only holds the place. */
  open?: string[];
};

export const REASON_MOST = 4000;

/** The fields that a decision "Change" starts with. */
export const fieldsOf = ({ role, departmentId, managerId, title, capacityHours }: PeoplePerson) => ({
  role,
  departmentId,
  managerId,
  title,
  capacityHours,
});

/**
 * The people changed while the review was written. A decision stays when its person is the same as before; the others
 * must be decided again.
 */
export function withPeopleOfNow(draft: ReviewDraft, people: PeoplePerson[]): ReviewDraft {
  const before = new Map(draft.decisions.map((d) => [d.userId, d]));
  const open = new Set(draft.open);
  const stays = (d: ReviewDecision) => before.get(d.userId)?.expectedMembershipVersion === d.expectedMembershipVersion;
  const fresh = initialDecisions(people);
  return {
    reason: draft.reason,
    decisions: fresh.map((d) => (stays(d) ? before.get(d.userId)! : d)),
    open: fresh.filter((d) => !stays(d) || open.has(d.userId)).map((d) => d.userId),
  };
}

export function useAccessReview() {
  const w = useWorkspace();
  const context = usePeopleContext();
  const history = usePeopleRead<{ items: AccessReviewView[] }>("/people/access-reviews");
  const [draft, setDraft, retire] = useRamInput<ReviewDraft>("$people-review", "draft", () => ({
    reason: "",
    decisions: [],
  }));
  const [search, setSearch] = useState("");
  const [review, setReview] = usePeopleResult<{ basis: string; value: AccessReviewView }>();
  const [done, setDone] = usePeopleResult<AccessReviewView>();
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const previewAction = usePeopleMutation("$people-review-preview");
  const action = usePeopleMutation("$people-review-complete");
  const basis = usePeopleEditorBasis(w.work?.serverBasis ?? w.work?.readBasis);
  const ready = context.ready && w.foreground;
  const presented = review?.basis === basis ? review.value : undefined;
  const current = ready ? presented : undefined;
  const visibleIDs = usePeopleRowIDs(
    context.data?.people
      .filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(search.toLowerCase()))
      .map((p) => p.id),
    basis,
  );
  const open = draft.open ?? [];
  const typed =
    !!draft.reason ||
    draft.decisions.some((d) => d.action !== "keep" || !!d.reason) ||
    (!!draft.open && open.length < draft.decisions.length);
  const sent = useUnsavedForm(typed);
  // The decisions hold copied roles and hours. The previewed review goes by itself (usePeopleResult).
  const [wasRefused, setWasRefused] = useState(false);
  if (context.denied !== wasRefused) {
    setWasRefused(context.denied);
    if (context.denied) {
      setSearch("");
      setConfirmed(false);
      setError("");
    }
  }
  const dropDraft = useEffectEvent(() => {
    retire();
  });
  useEffect(() => {
    if (context.denied) dropDraft();
  }, [context.denied]);

  const people = context.data?.people;
  const stale =
    ready &&
    !!people &&
    draft.decisions.length > 0 &&
    (people.length !== draft.decisions.length ||
      draft.decisions.some(
        (d) => people.find((p) => p.id === d.userId)?.membershipVersion !== d.expectedMembershipVersion,
      ));
  const capacitiesValid = draft.decisions.every((d) => d.action !== "change" || capacityValid(d.fields ?? {}));
  const checkable =
    ready && !!draft.reason.trim() && draft.decisions.length > 0 && !open.length && capacitiesValid;

  async function preview() {
    if (!checkable || previewAction.busy) return;
    setError("");
    previewAction.abandon();
    try {
      const value = await previewAction.execute<AccessReviewView>("/people/access-reviews/preview", {
        reason: draft.reason,
        decisions: draft.decisions.map((d) =>
          d.fields ? { ...d, fields: membershipForSubmission(d.fields) } : d,
        ),
      });
      setReview({ basis, value });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  /** @param onDone the review is finished, before the lists are read again */
  async function complete(onDone?: (review: AccessReviewView) => void) {
    const payload =
      action.attempt?.payload ??
      (current ? { previewId: current.previewId, expectedReviewVersion: current.version } : undefined);
    const path =
      action.attempt?.target?.path ?? (current ? "/people/access-reviews/" + current.id + "/complete" : "");
    if (!payload || !path) return;
    setError("");
    try {
      await action.execute<AccessReviewView>(path, payload, "POST", (value) => {
        retire(draft);
        sent();
        setDone(value);
        onDone?.(value);
      });
      history.retry();
    } catch (e) {
      if (saidNo(e)) action.abandon();
      setError((e as Error).message);
    }
  }

  return {
    context,
    ready,
    history,
    draft,
    setReason: (reason: string) => {
      setReview(undefined);
      setDraft({ ...draft, reason });
    },
    /** Takes everybody who is in the company now. @param undecided nobody has a decision yet */
    capture: (undecided = false) => {
      if (!ready || !people) return;
      setReview(undefined);
      const decisions = initialDecisions(people);
      setDraft({ reason: draft.reason, decisions, ...(undecided ? { open: decisions.map((d) => d.userId) } : {}) });
    },
    /** The people changed since they were taken. */
    stale,
    captureAgain: () => {
      if (!ready || !people) return;
      setReview(undefined);
      setDraft(withPeopleOfNow(draft, people));
    },
    /** People without a decision, also the hidden ones. */
    open,
    isOpen: (id: string) => open.includes(id),
    /** "Keep" for everybody who has no decision yet. */
    keepOthers: () => {
      setReview(undefined);
      setDraft({ ...draft, open: [] });
    },
    update: (id: string, change: Partial<ReviewDecision>) => {
      setReview(undefined);
      setDraft({
        ...draft,
        decisions: draft.decisions.map((d) => (d.userId === id ? { ...d, ...change } : d)),
        // A reason alone is no decision
        ...(draft.open && change.action ? { open: draft.open.filter((one) => one !== id) } : {}),
      });
    },
    search,
    setSearch,
    visibleIDs,
    capacitiesValid,
    checkable,
    preview,
    checking: previewAction.busy,
    /** The summary of the server. Any change takes it away: then it must be checked again. */
    current,
    /** The same to show, also for a moment while the access is checked again. Then nothing can be sent. */
    presented,
    backToDecisions: () => setReview(undefined),
    confirmed,
    setConfirmed,
    complete,
    finishing: action.busy,
    /** The answer was lost: it may be finished already. The same request can be sent again. */
    unknown: action.attempt?.state === "unknown",
    abandon: () => {
      action.abandon();
      setError("");
    },
    done,
    startAgain: () => {
      setDone(undefined);
      setReview(undefined);
    },
    error: error || action.error || previewAction.error,
    typed,
    /** Throws the review away. */
    discard: () => {
      retire();
      sent();
      setReview(undefined);
      setError("");
    },
  };
}
export type AccessReviewState = ReturnType<typeof useAccessReview>;
