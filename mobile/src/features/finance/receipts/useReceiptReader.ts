// M5-T10.1: a receipt that the server reads. No look. Each state has one simple text and one next step (U-FIN-08).
// What was read is only a suggestion: every uncertain value needs a tick, and the person makes the draft.
import { useEffect, useEffectEvent, useState } from "react";
import {
  blankFinanceDraft,
  reviewedReceiptIntent,
  type FinanceIntake,
  type ReceiptExtraction,
  type ReceiptJob,
  type ReceiptResult,
  type ReviewedFinanceDraft,
} from "../../../../../shared/finance/assistanceIntent";
import { parseExactMoney } from "../../../../../shared/finance/money";
import { useExecutionMutation, useExecutionRead } from "../../../execution";
import { useRamInput } from "../../../ramInput";
import { companyDate } from "../../../workDates";
import { draftOf, expenseProblems, hasMoneyRights, withoutCommas, type ExpenseProblem } from "../../expenses/expenseRules";
import { notSentMessage } from "../../shell/keepForm";
import { spokenMessage } from "../../shell/messages";
import { useUnsavedForm } from "../../shell/unsavedForm";
import type { WorkData } from "../../shell/workspaceTypes";
import { ASK_AGAIN, SLOW_AFTER, type FileProblem } from "./useFileIntake";
import { useKept } from "./useKept";

export type ReadingState =
  | "loading" | "notLoaded" | "gone" | "photo" | "file" | "checking" | "rejected" | "notChecked" | "stopped"
  | "ask" | "reading" | "notRead" | "ready" | "made" | FileProblem["kind"];
export type ReadingNext =
  | "wait" | "tryAgain" | "takePhoto" | "chooseFile" | "startAgain" | "read" | "check" | "newExpense" | "finance";

export const READING: Record<ReadingState, { title: string; detail: string; next: ReadingNext }> = {
  loading: { title: "Looking for the file", detail: "One moment.", next: "wait" },
  notLoaded: { title: "The file did not load", detail: "Check your connection, then try again.", next: "tryAgain" },
  gone: {
    title: "This file is not there any more",
    detail: "This is not available any more. Files go away after some time and after a new sign-in. Start again.",
    next: "startAgain",
  },
  photo: { title: "Take the photo", detail: "The whole receipt must be in the picture.", next: "takePhoto" },
  file: { title: "Choose the same file again", detail: "The app does not keep files on the phone.", next: "chooseFile" },
  checking: { title: "Checking the file", detail: "This takes a moment.", next: "wait" },
  rejected: { title: "We cannot use this file", detail: "The safety check refused it. Take another one.", next: "startAgain" },
  notChecked: { title: "The check did not work", detail: "The file is still there. Try again.", next: "tryAgain" },
  stopped: { title: "The check stopped", detail: "This file cannot be used any more. Start again.", next: "startAgain" },
  ask: { title: "The receipt can be read now", detail: "The server reads it. You check every value.", next: "read" },
  reading: { title: "Reading", detail: "This takes a moment.", next: "wait" },
  notRead: { title: "We could not read this receipt", detail: "Try again, or fill the form by hand.", next: "tryAgain" },
  ready: { title: "Ready", detail: "Check every value, then make a draft.", next: "check" },
  made: { title: "The draft is made already", detail: "You find it in Finance.", next: "finance" },
  off: { title: "Reading receipts is not switched on", detail: "Fill the form by hand.", next: "newExpense" },
  byHand: {
    title: "We cannot read this kind of file",
    detail: "Take a photo of the receipt, or fill the form by hand.",
    next: "newExpense",
  },
  full: {
    title: "There is no room for one more file",
    detail: "Remove a file that is not finished, then try again.",
    next: "startAgain",
  },
  camera: { title: "The camera is off for this app", detail: "Turn it on in Settings, or choose a file.", next: "chooseFile" },
  offline: { title: "No answer from the server", detail: "Try again is safe.", next: "tryAgain" },
  other: { title: "It did not work", detail: "Try again is safe.", next: "tryAgain" },
};
export const NEXT_WORDS: Record<Exclude<ReadingNext, "wait">, string> = {
  tryAgain: "Try again",
  takePhoto: "Take photo",
  chooseFile: "Choose file",
  startAgain: "Start again",
  read: "Read this receipt",
  check: "Check the values",
  newExpense: "New expense",
  finance: "Open Finance",
};

/** The state of a file, before a reading is made of it. "clean" is null for a bank file: then its own page goes on. */
export function intakeState(
  { state, purpose, assessment }: Pick<FinanceIntake, "state" | "purpose" | "assessment">,
  { hasFile = false, agreed = false } = {},
): ReadingState | null {
  switch (state) {
    case "capture_reserved":
      return hasFile ? "checking" : "photo";
    case "reserved":
      return hasFile ? "checking" : "file";
    case "uploaded":
      return "checking";
    case "scanning":
      if (assessment?.status === "rejected") return "rejected";
      if (assessment?.status === "failed") return assessment.retryable ? "notChecked" : "stopped";
      return assessment?.status === "stale" ? "stopped" : "checking";
    case "clean":
      return purpose === "statement" ? null : agreed ? "reading" : "ask";
    case "rejected":
      return "rejected";
    default:
      return "gone";
  }
}

export function jobState({ status }: Pick<ReceiptJob, "status">, hasResult = true): ReadingState {
  switch (status) {
    case "ready":
      return hasResult ? "ready" : "reading";
    case "queued":
    case "running":
      return "reading";
    case "accepted":
      return "made";
    default:
      return "notRead"; // failed, stopped, or its receipt changed
  }
}

export interface Unfinished {
  key: string;
  name: string;
  state: ReadingState;
  intake?: FinanceIntake;
  job?: ReceiptJob;
}
/** The newest reading of every receipt, then the files that nobody has read yet. */
export function unfinishedReceipts(intakes: readonly FinanceIntake[], jobs: readonly ReceiptJob[]): Unfinished[] {
  const seen = new Set<string>();
  const rows: Unfinished[] = [];
  const finished = new Set(jobs.filter(({ status }) => status === "accepted").map(({ sourceId }) => sourceId));
  for (const job of jobs) {
    if (seen.has(job.sourceId) || finished.has(job.sourceId) || job.status === "cancelled") continue;
    seen.add(job.sourceId);
    const intake = intakes.find(({ id }) => id === job.sourceId);
    rows.push({
      key: job.id,
      name: intake?.fileName || (job.sourceKind === "intake" ? "Receipt" : "Receipt of an expense"),
      state: jobState(job),
      intake,
      job,
    });
  }
  for (const intake of intakes)
    if (intake.purpose === "receipt" && !seen.has(intake.id) && !finished.has(intake.id))
      rows.push({
        key: intake.id,
        name: intake.fileName || "Photo that is not taken yet",
        state: intakeState(intake) ?? "ask",
        intake,
      });
  return rows;
}

export function useUnfinishedReceipts() {
  const files = useExecutionRead<{ items: FinanceIntake[] }>("/finance/intakes");
  const readings = useExecutionRead<{ items: ReceiptJob[] }>("/finance/receipt-extractions");
  const intakes = useKept(files);
  const jobs = useKept(readings);
  return {
    rows: intakes && jobs ? unfinishedReceipts(intakes.items, jobs.items) : undefined,
    failed: !!files.error || !!readings.error,
    denied: !!files.denied || !!readings.denied,
    reload: () => {
      files.retry();
      readings.retry();
    },
  };
}

/** One reading. It asks again by itself until the server is ready. */
export function useReading(jobId: string) {
  const read = useExecutionRead<ReceiptExtraction>("/finance/receipt-extractions/" + jobId);
  const extraction = useKept(read);
  const [asked, setAsked] = useState(0);
  const state: ReadingState = read.denied
    ? "gone"
    : read.error
      ? "notLoaded"
      : extraction
        ? jobState(extraction.job, !!extraction.result)
        : "loading";
  const again = useEffectEvent(() => {
    setAsked((times) => times + 1);
    read.retry();
  });
  const waits = !!read.data && state === "reading";
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => again(), ASK_AGAIN);
    return () => clearTimeout(timer);
  }, [waits, read.data]);
  return { state, extraction, slow: asked >= SLOW_AFTER, reload: read.retry };
}

export type FoundKey = "title" | "vendor" | "amountText" | "expenseDate" | "currencyText" | "invoiceNumber";
export interface FoundRow {
  key: string;
  label: string;
  values: string[];
  /** What the server is not sure about. Empty: it is sure. */
  doubts: string[];
}
const FOUND: { key: FoundKey; label: string }[] = [
  { key: "vendor", label: "Vendor" },
  { key: "amountText", label: "Amount" },
  { key: "expenseDate", label: "Date" },
  { key: "currencyText", label: "Currency" },
  { key: "invoiceNumber", label: "Invoice number" },
  { key: "title", label: "What was purchased" },
];

export function foundRows({ candidates: { fields, unresolved } }: Pick<ReceiptResult, "candidates">): FoundRow[] {
  const doubtsOf = (key: string) =>
    unresolved.filter((one) => one === key || (key === "currencyText" && one === "currencyMismatch"));
  const rows: FoundRow[] = FOUND.map(({ key, label }) => ({ key, label, values: fields[key] ?? [], doubts: doubtsOf(key) }));
  const known = new Set(rows.flatMap(({ doubts }) => doubts));
  // A doubt that this app does not know yet must also get its tick
  for (const one of unresolved) if (!known.has(one)) rows.push({ key: one, label: "Another value", values: [], doubts: [one] });
  return rows;
}

const realDay = (text: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const day = new Date(text + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(text);
};
/** What "Use this" writes into the form. null: it does not fit, so the person types it. */
export function foundPatch(key: string, value: string): Partial<ReviewedFinanceDraft> | null {
  const text = value.trim();
  switch (key as FoundKey) {
    case "title":
      return text ? { title: text } : null;
    case "vendor":
      return text ? { vendor: text } : null;
    case "invoiceNumber":
      return text ? { invoiceNumber: text } : null;
    case "expenseDate":
      return realDay(text) ? { expenseDate: text } : null;
    case "amountText": {
      const amount = withoutCommas(text);
      try {
        parseExactMoney(amount);
        return { amount };
      } catch {
        return null;
      }
    }
    default:
      return null; // the currency is the one of the company
  }
}

export type ReviewField = ExpenseProblem["field"];
export type ReadyExtraction = ReceiptExtraction & { result: ReceiptResult };

/** The form beside a reading. It is kept in the memory of the app until the draft is made or the access ends. */
export function useReceiptReview(extraction: ReadyExtraction, work: WorkData, onMade: (expenseId: string) => void) {
  const { job, result } = extraction;
  const path = "/finance/receipt-extractions/" + job.id;
  const form = "$receipt-review:" + job.id;
  const start = (): ReviewedFinanceDraft => {
    const draft = blankFinanceDraft();
    const target = work.expenses.find(({ id }) => id === job.targetExpenseId);
    if (target) {
      const saved = draftOf(target);
      for (const key of Object.keys(draft) as (keyof ReviewedFinanceDraft)[]) draft[key] = saved[key];
    }
    return draft;
  };
  const [typed, setTyped, retireTyped] = useRamInput(form, "fields", start);
  const [ticked, setTicked, retireTicked] = useRamInput<string[]>(form, "uncertainties", []);
  // The receipt of an expense: only its sender and finance may put a copy with a new draft (the rule of the server)
  const canAttach =
    job.sourceKind === "intake" ||
    (!job.targetExpenseId &&
      (hasMoneyRights(work.me.role) ||
        work.expenses.some(
          ({ createdBy, receipts }) => createdBy === work.me.id && receipts.some(({ id }) => id === job.sourceId),
        )));
  const [wanted, setAttach, retireAttach] = useRamInput(form, "copy", job.sourceKind === "intake");
  const attach = wanted && canAttach;
  const [review, setReview] = useState<Record<string, unknown> | undefined>(undefined);
  const [error, setError] = useState("");
  const accept = useExecutionMutation("$receipt-accept:" + job.id, [path]);
  const { attempt, busy } = accept;
  // Who can see it, asked with exactly the values that are sent
  const audience = useExecutionRead<{ audienceUserIds: string[]; evidenceNotice: string }>(
    path + "/accept-preview",
    !!review || !!attempt,
    attempt?.payload ?? review,
  );

  const draft = { ...typed, departmentId: job.destinationDepartmentId };
  const zone = work.company.timezone || "Asia/Kolkata";
  const [now] = useState(() => new Date());
  const today = companyDate(now, zone);
  const problems = expenseProblems(
    { ...draft, receiptExceptionReason: attach ? "" : draft.receiptExceptionReason, version: 0 },
    { departments: [{ id: draft.departmentId }], categories: work.expenseCategories, today, zone },
  );
  const rows = foundRows(result);
  const { unresolved } = result.candidates;
  const isTicked = (row: FoundRow) => row.doubts.every((one) => ticked.includes(one));
  const unticked = rows.filter((row) => !isTicked(row));
  const locked = busy || !!attempt;
  const changed = JSON.stringify(typed) !== JSON.stringify(start()) || ticked.length > 0;
  const sent = useUnsavedForm(changed && !locked);

  const edit = (change: () => void) => {
    if (locked) return;
    change();
    setReview(undefined);
    setError("");
  };

  async function make() {
    const payload = attempt?.payload ?? review;
    if (!payload || busy) return;
    setError("");
    try {
      await accept.execute<{ id: string }>(path + "/accept", payload, "POST", ({ id }) => {
        retireTyped();
        retireTicked();
        retireAttach();
        setReview(undefined);
        sent();
        onMade(id);
      });
    } catch (failure) {
      const status = (failure as { status?: unknown } | null)?.status;
      // The server said no: nothing was made, so every field can change again
      if (typeof status === "number" && status >= 400 && status < 500) accept.abandon();
      setError(spokenMessage(notSentMessage(failure, { title: "Draft not made" })));
    }
  }

  return {
    draft,
    rows,
    today,
    zone,
    problems,
    unticked,
    isTicked,
    canAttach,
    attach,
    /** Sent, but no answer came. */
    unsure: !!attempt && !busy,
    locked,
    busy,
    error,
    checking: !!review && !attempt,
    audience,
    update: (patch: Partial<ReviewedFinanceDraft>) => edit(() => setTyped((old) => ({ ...old, ...patch }))),
    tick: (row: FoundRow, on: boolean) =>
      edit(() => setTicked((old) => [...old.filter((one) => !row.doubts.includes(one)), ...(on ? row.doubts : [])])),
    setAttach: (on: boolean) => edit(() => setAttach(on)),
    /** Opens the last look. false: something is missing. */
    look: () => {
      if (locked || problems.length || unticked.length) return false;
      const clean: ReviewedFinanceDraft = {
        ...draft,
        amount: withoutCommas(draft.amount),
        title: draft.title.trim(),
        vendor: draft.vendor.trim(),
        invoiceNumber: draft.invoiceNumber.trim(),
        description: draft.description.trim(),
        receiptExceptionReason: attach ? "" : draft.receiptExceptionReason.trim(),
      };
      setError("");
      setReview(reviewedReceiptIntent(extraction, clean, attach, unresolved));
      return true;
    },
    stopLooking: () => setReview(undefined),
    make,
  };
}
export type ReceiptReview = ReturnType<typeof useReceiptReview>;
