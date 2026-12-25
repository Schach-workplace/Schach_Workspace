// M3-T07.1: from a suggestion of AI to a real task, expense or request. The person fills in what is missing, the
// server says who will see it, and only after a tick it is sent. When the answer is lost, the same request with the
// same key goes again, so one suggestion never makes two tasks.
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  emptyIntelligenceAuthored,
  intelligencePublicationOperation,
  intelligenceReviewIdentity,
  intelligenceReviewRequest,
  type IntelligenceAuthored,
} from "../../../../../shared/intelligence/publication";
import type { IntelligenceCandidate, IntelligenceJob } from "../../../../../shared/intelligence/types";
import { businessAttemptGeneration, clearAttemptScope, subscribeAttempts } from "../../../businessAttempts";
import { client } from "../../../client";
import { clearConversationDrafts } from "../../../conversationDrafts";
import { useExecutionMutation, useExecutionRead } from "../../../execution";
import { intelligenceRequest } from "../../../intelligenceClient";
import { useRamInput } from "../../../ramInput";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { useWorkspace } from "../../shell/WorkspaceProvider";

export type DraftKind = IntelligenceCandidate["kind"];
/** `typed`: an empty title was made empty by the person, so the words of AI do not come back. */
export type DraftFields = IntelligenceAuthored & { typed: ("title" | "description")[] };
export type DraftProblem = { place: keyof IntelligenceAuthored; note: string; detail: string };
export type DraftPreview = {
  audienceUserIds: string[];
  notice: string;
  intelligenceReviewHash: string;
  outcome?: "created" | "existing";
  existingTaskId?: string;
  existingTaskTitle?: string;
};
export type DraftResult = { id: string; outcome?: string };

const EMPTY: DraftFields = { ...emptyIntelligenceAuthored, typed: [] };

export function draftProblem(
  kind: DraftKind,
  fields: IntelligenceAuthored,
  chat: { needed: boolean; actionKnown: boolean },
): DraftProblem | null {
  if (!fields.title.trim()) return { place: "title", note: "Title is missing", detail: "Give it a title." };
  if (chat.needed && !fields.anchorMessageId)
    return { place: "anchorMessageId", note: "The message is missing", detail: "Choose the message it comes from." };
  if (kind === "task") {
    if (chat.needed && !chat.actionKnown)
      return { place: "actionId", note: "The part of the message is missing", detail: "Choose what this task is about." };
    if (!fields.ownerId) return { place: "ownerId", note: "Owner is missing", detail: "Choose who does it." };
    if (!fields.reviewerId) return { place: "reviewerId", note: "Reviewer is missing", detail: "Choose who checks it." };
    if (fields.reviewerId === fields.ownerId)
      return { place: "reviewerId", note: "Choose another reviewer", detail: "The owner cannot check their own work." };
    if (!fields.dueDate) return { place: "dueDate", note: "Deadline is missing", detail: "Choose a day." };
  }
  if (kind === "intake" && !fields.departmentId)
    return { place: "departmentId", note: "Department is missing", detail: "Choose who looks at the request." };
  if (kind === "expense") {
    if (!/^\d+(\.\d{1,2})?$/.test(fields.amount) || !Number(fields.amount))
      return { place: "amount", note: "Amount is missing", detail: "Write the amount." };
    if (!fields.categoryId) return { place: "categoryId", note: "Category is missing", detail: "Choose a category." };
    if (!fields.expenseDate) return { place: "expenseDate", note: "Date is missing", detail: "Choose the day it was paid." };
  }
  return null;
}

type HelpDraft = {
  jobId: string;
  index: number;
  kind: DraftKind;
  job?: IntelligenceJob; // only while its result may be used
  refused: boolean;
  /** Also called when the person left the page meanwhile (`here` is false), so that it is remembered. */
  onCreated: (result: DraftResult, here: boolean) => void;
};

/** Give the form a key with the request, the kind and the place of the suggestion. */
export function useHelpDraft({ jobId, index, kind, job, refused, onCreated }: HelpDraft) {
  const w = useWorkspace();
  const form = "$intelligence-review:" + jobId + ":" + index;
  const access = "/intelligence/jobs/" + jobId + "/publication-access";
  const [kept, setKept, retireKept] = useRamInput<DraftFields>(form, "authored", EMPTY);
  const mutation = useExecutionMutation(form);
  const { attempt } = mutation;
  const unknown = attempt?.state === "unknown";
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [answer, setAnswer] = useState<{ basis: string; preview: DraftPreview }>();
  const [ticked, setTicked] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const result = job?.state === "ready" ? job.result : undefined;
  const candidate = result?.operation === "action_draft" ? result.candidates[index] : undefined;
  const publication = job?.publication;
  const messages = publication?.sources ?? [];
  const inChat = !!publication?.conversationId;

  // One message or one part is no choice, so nobody has to make it
  const anchorMessageId = kept.anchorMessageId || (messages.length === 1 ? messages[0].messageId : "");
  const anchor = messages.find(({ messageId }) => messageId === anchorMessageId);
  const parts = useExecutionRead<{ actions: { id: string; title: string; sourceRevision: number }[] }>(
    `/conversations/${publication?.conversationId ?? ""}/work-actions?anchorMessageId=${encodeURIComponent(anchorMessageId)}`,
    inChat && kind === "task" && !!anchor,
    undefined,
    { refreshOnWorkspaceUpdate: false },
  );
  const actions = parts.data
    ? [
        { id: "primary", title: "The whole message" },
        ...parts.data.actions.filter(({ sourceRevision }) => sourceRevision === anchor?.revision),
      ]
    : [];
  const actionId = kept.actionId || (actions.length === 1 ? actions[0].id : "");

  const fields: IntelligenceAuthored = {
    ...kept,
    title: kept.typed.includes("title") ? kept.title : (candidate?.title ?? ""),
    description: kept.typed.includes("description") ? kept.description : (candidate?.description ?? ""),
    anchorMessageId: anchor ? anchorMessageId : "",
    actionId,
    currency: w.work?.company.currency ?? "",
  };
  const missing = draftProblem(kind, fields, {
    needed: inChat,
    actionKnown: actions.some(({ id }) => id === actionId),
  });

  // A changed word, another result, person or right: the check before does not count any more
  const retirement = useSyncExternalStore(subscribeAttempts, businessAttemptGeneration);
  const basis = JSON.stringify([
    client.endpoint, client.generation, w.company, w.session?.user.id, w.work?.readBasis, w.policyEpoch, w.foreground,
    retirement, job && intelligenceReviewIdentity(job, index, kind), fields,
  ]);
  // Counted, not compared: after a moment in the background the words are the same, but an answer of before is too old
  const round = useRef(0);
  useLayoutEffect(() => {
    round.current++;
  }, [basis]);
  if (answer && !w.foreground) setAnswer(undefined);
  const preview = answer?.basis === basis ? answer.preview : undefined;
  const agreed = !!preview && ticked === basis;

  // --- The answer to the sending was lost ---
  const proof = useExecutionRead<{ current: boolean; committed: boolean }>(access, unknown, {
    intelligenceBasis: attempt?.payload?.intelligenceBasis,
    retryKey: attempt?.retryKey,
    operation: intelligencePublicationOperation(attempt?.target?.path),
  });
  const checkProof = useEffectEvent(() => proof.retry());
  useEffect(() => {
    if (!unknown) return;
    const timer = setInterval(checkProof, 5000);
    return () => clearInterval(timer);
  }, [unknown]);

  // This stays: the first try may have arrived, so nothing can be sent from this form any more
  const [ended, setEnded] = useState(false);
  if (unknown && proof.denied && !ended) setEnded(true);
  const denied = ended || (!unknown && refused);
  const typed = JSON.stringify(kept) !== JSON.stringify(EMPTY);
  const sent = useUnsavedForm(typed && !denied);
  const forget = useEffectEvent(() => {
    clearAttemptScope(mutation.scope);
    clearConversationDrafts(w.company, w.session?.user.id ?? "", form);
  });
  useEffect(() => {
    if (denied) forget();
  }, [denied, form]);

  async function check() {
    if (!job || !candidate || missing || checking || attempt) return;
    const asked = round.current;
    const current = () => alive.current && round.current === asked;
    setError("");
    setChecking(true);
    try {
      const plan = intelligenceReviewRequest(job, candidate, fields, "", w.work?.company.currency);
      const next = await intelligenceRequest<DraftPreview>(
        w.company,
        plan.previewPath,
        plan.previewPath.endsWith("/task-preview")
          ? plan.previewPayload
          : { ...plan.previewPayload, retryKey: "intelligence-review" },
      );
      if (current()) setAnswer({ basis, preview: next });
    } catch (failure) {
      if (current()) setError((failure as Error).message);
    } finally {
      if (alive.current) setChecking(false);
    }
  }

  async function send(path: string, payload: Record<string, unknown>) {
    const again = unknown;
    const notMade = proof.data?.committed === false;
    setError("");
    try {
      await mutation.execute<DraftResult>(path, payload, "POST", (made) => {
        retireKept(kept);
        sent();
        onCreated(made, alive.current);
      });
    } catch (failure) {
      if (!alive.current) return;
      const { status = 0, message } = failure as { status?: number; message?: string };
      const no = status >= 400 && status < 500;
      // A clear no to a first try made nothing. A second try only when the server also says that nothing is there
      if (no && (!again || notMade)) mutation.abandon();
      setError(no && message ? message : "No answer came. It may be made already. Try again: it is never made twice.");
    }
  }

  return {
    fields,
    set: (patch: Partial<IntelligenceAuthored>) => {
      setError("");
      setKept((old) => ({
        ...old,
        ...patch,
        ...(patch.anchorMessageId === undefined ? {} : { actionId: "" }),
        typed: [
          ...new Set([
            ...old.typed,
            ...(patch.title === undefined ? [] : ["title" as const]),
            ...(patch.description === undefined ? [] : ["description" as const]),
          ]),
        ],
      }));
    },
    inChat,
    messages,
    actions,
    /** The parts of the message are on their way, or could not be read. */
    parts: { loading: parts.loading, failed: !!parts.error, readAgain: parts.retry },
    available: !!job && !!candidate && !!publication?.allowed,
    denied,
    missing,
    preview,
    agreed,
    agree: (yes: boolean) => setTicked(yes ? basis : ""),
    check: () => void check(),
    checking,
    unknown: unknown && !mutation.busy,
    /** The server says if the first try may go again. */
    canTryAgain: !!proof.data?.current,
    busy: mutation.busy,
    error,
    create() {
      if (mutation.busy) return;
      if (attempt) {
        if (unknown && proof.data?.current && attempt.target) void send(attempt.target.path, attempt.payload);
        return;
      }
      if (!job || !candidate || missing || !preview || !agreed) return;
      const plan = intelligenceReviewRequest(
        job, candidate, fields, preview.intelligenceReviewHash, w.work?.company.currency,
      );
      void send(plan.path, plan.payload);
    },
  };
}
