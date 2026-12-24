// M11-T29.1: writing a guide and checking one. Moved out of KnowledgeScreen.tsx. The server decides: only the writer
// changes a guide, only the named reviewer publishes it, and every change makes it a draft again.
//
// The typed text stays in the memory of the app with the version that it started from. After an unknown result the same
// data and key are sent again, or the person discards it: so there are never two guides.
import { useState } from "react";
import { knowledgeDraft, knowledgeSubmission } from "../../../../shared/knowledge/drafts";
import type {
  KnowledgeArticle,
  KnowledgeFields,
  KnowledgeMutationResult,
  KnowledgeReviewInput,
} from "../../../../shared/knowledge/types";
import { useExecutionMutation } from "../../execution";
import { useRamInput } from "../../ramInput";
import { useUnsavedForm } from "../shell/unsavedForm";
import { notSavedWords, refusedForWords, type FormProblem } from "./formAnswer";

/** The server refuses more. */
export const GUIDE_MOST = { title: 160, body: 16_000, readers: 100, reason: 2_000 } as const;

export type GuideField = "title" | "body" | "reviewerId" | "reviewDueDate" | "readerIds" | "confirmed";

/** What is missing, in the order of the form. */
export function guideProblems(fields: KnowledgeFields, confirmed: boolean): FormProblem<GuideField>[] {
  const problems: FormProblem<GuideField>[] = [];
  if (!fields.title.trim()) problems.push({ field: "title", note: "Title is missing", text: "Give the guide a title." });
  if (!fields.body.trim()) problems.push({ field: "body", note: "Text is missing", text: "Write how the job is done." });
  if (!fields.reviewerId)
    problems.push({ field: "reviewerId", note: "Reviewer is missing", text: "Choose who checks the guide." });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.reviewDueDate))
    problems.push({ field: "reviewDueDate", note: "Date is missing", text: "Choose when the guide is checked again." });
  if (fields.readerIds.length > GUIDE_MOST.readers)
    problems.push({
      field: "readerIds",
      note: "Too many people",
      text: `Choose at most ${GUIDE_MOST.readers} people. You have ${fields.readerIds.length}.`,
    });
  if (!confirmed)
    problems.push({ field: "confirmed", note: "1 check left", text: "Look who can read it, then tick the box." });
  return problems;
}

export type GuideSaved = { id: string; change: "saved" | "archived" | "restored" };

export type GuideFormOptions = {
  article?: KnowledgeArticle; // the newest version that was read. Without it: a new guide
  /** Saved by the server. It comes before the rest of the app reads again, and also when the access changes then. */
  onCommitted?: (saved: GuideSaved) => void;
  onSaved?: (id: string) => void;
};

export function useGuideForm({ article: latest, onCommitted, onSaved }: GuideFormOptions) {
  const form = "$knowledge:" + (latest?.id ?? "new") + ":edit";
  const [authored, setAuthored, retireAuthored] = useRamInput<{
    source: KnowledgeArticle | undefined;
    fields: KnowledgeFields;
  }>(form, "boundDraft", () => ({ source: latest, fields: knowledgeDraft(latest) }));
  const { source, fields } = authored;
  const action = useExecutionMutation(form, source ? ["/knowledge/" + source.id] : []);
  const { attempt } = action;
  const shown = knowledgeSubmission(fields, attempt);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const typed = JSON.stringify(fields) !== JSON.stringify(knowledgeDraft(source));
  const sent = useUnsavedForm(typed);
  const problems = attempt ? [] : guideProblems(fields, confirmed);
  const locked = action.busy || !!attempt;

  async function send(values: KnowledgeFields) {
    const payload = attempt?.payload ?? { ...values, ...(source ? { expectedVersion: source.version } : {}) };
    const change =
      payload.state === "archived" ? "archived" : source?.state === "archived" ? "restored" : "saved";
    setError("");
    try {
      setAuthored(authored);
      const result = await action.execute<KnowledgeMutationResult>(
        "/knowledge" + (source ? "/" + source.id : ""),
        payload,
        source ? "PATCH" : "POST",
        ({ id }) => {
          retireAuthored(authored);
          sent();
          onCommitted?.({ id, change });
        },
      );
      retireAuthored(authored);
      onSaved?.(result.id);
    } catch (problem) {
      if (refusedForWords(problem)) action.abandon();
      setError(notSavedWords(problem, "guide"));
    }
  }

  return {
    source,
    shown,
    typed,
    confirmed,
    problems,
    error,
    busy: action.busy,
    unknown: !!attempt && !action.busy, // sent, but no answer came
    locked,
    /** Another version is there: saving would be refused. */
    changed: !locked && !!source && !!latest && source.version < latest.version,
    /** Every change takes the check of the readers away: the form asks again. */
    set: (values: Partial<KnowledgeFields>) => {
      if (locked) return;
      setConfirmed(false);
      setAuthored((old) => ({ ...old, fields: { ...old.fields, ...values } }));
    },
    setConfirmed,
    save: async () => {
      if (attempt || !problems.length) await send(fields);
    },
    /** Archive or restore. It changes nothing else, so what was typed is not sent. */
    changeState: async (state: "archived" | "draft") => {
      if (source && !attempt) await send({ ...knowledgeDraft(source), state });
    },
    /** Keeps the typed text and puts it on the newest version. */
    goOn: () => {
      setConfirmed(false);
      setError("");
      setAuthored((old) => ({ ...old, source: latest }));
    },
    discard: () => {
      action.abandon();
      retireAuthored(authored);
      setConfirmed(false);
      setError("");
    },
  };
}

export type GuideDecision = KnowledgeReviewInput["decision"];
type Check = { decision: GuideDecision; reason: string };

export type GuideReviewOptions = {
  article: KnowledgeArticle;
  onCommitted?: (decision: GuideDecision) => void;
  onSaved?: () => void;
};

/** The decision belongs to the version that the reviewer read. */
export function useGuideReview({ article: latest, onCommitted, onSaved }: GuideReviewOptions) {
  const form = "$knowledge:" + latest.id + ":review";
  const action = useExecutionMutation(form, ["/knowledge/" + latest.id]);
  const [authored, setAuthored, retireAuthored] = useRamInput<{ source: KnowledgeArticle; fields: Check }>(
    form,
    "boundDraft",
    () => ({ source: latest, fields: { decision: "return", reason: "" } }),
  );
  const { source, fields } = authored;
  const { attempt } = action;
  const shown = (attempt?.payload as Check | undefined) ?? fields;
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const sent = useUnsavedForm(!!fields.reason || fields.decision !== "return");
  const locked = action.busy || !!attempt;

  return {
    article: source,
    shown,
    confirmed,
    error,
    busy: action.busy,
    unknown: !!attempt && !action.busy,
    locked,
    changed: !locked && source.version < latest.version,
    canSend: !action.busy && (!!attempt || (confirmed && !!fields.reason.trim())),
    set: (values: Partial<Check>) => {
      if (locked) return;
      setConfirmed(false);
      setAuthored((old) => ({ ...old, fields: { ...old.fields, ...values } }));
    },
    setConfirmed,
    send: async () => {
      if (!attempt && (!confirmed || !fields.reason.trim())) return;
      setError("");
      try {
        setAuthored(authored);
        await action.execute(
          "/knowledge/" + source.id + "/review",
          attempt?.payload ?? { ...fields, expectedVersion: source.version },
          "POST",
          () => {
            retireAuthored(authored);
            sent();
            onCommitted?.(shown.decision);
          },
        );
        retireAuthored(authored);
        onSaved?.();
      } catch (problem) {
        if (refusedForWords(problem)) action.abandon();
        setError(notSavedWords(problem, "guide"));
      }
    },
    /** The reviewer read the newest version. The reason stays. */
    goOn: () => {
      setConfirmed(false);
      setError("");
      setAuthored((old) => ({ ...old, source: latest }));
    },
    discard: () => {
      action.abandon();
      retireAuthored(authored);
      setConfirmed(false);
      setError("");
    },
  };
}
