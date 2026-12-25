// M5-T11.1: bank lines and the paid expenses that belong to them. No look. A match only says "these two belong
// together": it pays nothing and changes no expense.
import { useRef, useState } from "react";
import type {
  ReconciliationAllocation,
  ReconciliationHistory,
  ReconciliationRead,
  StatementImport,
} from "../../../../../shared/finance/assistanceIntent";
import { client } from "../../../client";
import { useExecutionGuard, useExecutionMutation, useExecutionRead } from "../../../execution";
import { useRamInput } from "../../../ramInput";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { fileProblem } from "../receipts/useFileIntake";
import { useKept } from "../receipts/useKept";

export type LineFilter = "open" | "matched" | "all" | "aside";
const ASKED: Record<LineFilter, string> = { open: "unmatched", matched: "matched", all: "all", aside: "dismissed" };

/** What the server sends on top of the shared type. */
export type Decision = { id?: string; action: string; reason: string; actorId?: string; createdAt?: string; suggestionBasis?: string };
export type BankLine = Omit<ReconciliationRead["items"][number], "history"> & { history: Decision[] };
type Lines = Omit<ReconciliationRead, "items"> & { items: BankLine[] };
export type PaidExpense = ReconciliationRead["unallocatedExpenses"][number];
export type LineState = "open" | "matched" | "aside";

export const matchOf = (line: BankLine, allocations: readonly ReconciliationAllocation[]) =>
  allocations.find(({ rowId, active }) => active && rowId === line.row.id);

/** Set aside is the newest decision, and only while the suggestions are still the ones that were refused. */
export function lineState(line: BankLine, allocations: readonly ReconciliationAllocation[]): LineState {
  if (matchOf(line, allocations)) return "matched";
  const [newest] = line.history;
  const same = !newest?.suggestionBasis || newest.suggestionBasis === line.suggestionBasis;
  return newest?.action === "dismiss" && same ? "aside" : "open";
}

/** The server also counts lines that are set aside as open. Here each line stands in one list. */
export const linesOf = (filter: LineFilter, lines: readonly BankLine[], allocations: readonly ReconciliationAllocation[]) =>
  filter === "all" ? [...lines] : lines.filter((line) => lineState(line, allocations) === filter);

/** One bank line fits exactly one paid expense: the same amount and currency. The suggested ones come first. */
export function fittingExpenses({ row, suggestions }: BankLine, expenses: readonly PaidExpense[]): PaidExpense[] {
  if (row.signedAmountMinor >= 0) return [];
  const suggested = (id: string) => suggestions.some(({ expenseId }) => expenseId === id);
  return expenses
    .filter((one) => one.currency === row.currency && one.amountMinor === -row.signedAmountMinor)
    .sort((a, b) => Number(suggested(b.id)) - Number(suggested(a.id)));
}

export const lineName = ({ row }: Pick<BankLine, "row">) => row.description || row.reference || "Bank line";

export function useBankLines(importId: string, filter: LineFilter) {
  const imports = useExecutionRead<{ items: StatementImport[] }>("/finance/statement-imports");
  const path = `/finance/reconciliation?state=${ASKED[filter]}&importId=${encodeURIComponent(importId)}`;
  const read = useExecutionRead<Lines>(path);
  const files = useKept(imports);
  // The same list stays while it is read again, so that an open line does not close. Another list starts empty
  const [kept, setKept] = useState<{ path: string; data: Lines } | null>(null);
  if (read.denied && kept) setKept(null);
  else if (read.data && kept?.data !== read.data) setKept({ path, data: read.data });
  const data = read.denied ? undefined : (read.data ?? (kept?.path === path ? kept.data : undefined));
  return {
    files: files?.items,
    lines: data ? linesOf(filter, data.items, data.allocations) : undefined,
    allocations: data?.allocations ?? [],
    expenses: data?.unallocatedExpenses ?? [],
    denied: !!read.denied || !!imports.denied,
    failed: !!read.error || !!imports.error,
    reload: () => {
      imports.retry();
      read.retry();
    },
  };
}

const statusOf = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : 0;
};
const isRefused = (error: unknown) => statusOf(error) >= 400 && statusOf(error) < 500;
/** Somebody else was faster, or the line and the expense changed. */
const CHANGED = "Somebody changed this meanwhile. Close this and look at the line again.";
const wordsOf = (error: unknown) => (isRefused(error) ? CHANGED : fileProblem(error).text);

export type LineAnswer = "match" | "aside" | "undo";

/** Match, set aside and undo for one line. Each needs a reason, and a lost answer is sent again as it was. */
export function useLineDecision(line: BankLine, match: ReconciliationAllocation | undefined, onDone: (answer: LineAnswer) => void) {
  const { row, suggestionBasis } = line;
  const form = "$bank-row:" + row.id;
  const [reason, setReason, retireReason] = useRamInput(form, "reason", "");
  const [selected, setSelected, retireSelected] = useRamInput(form, "selected", "");
  const undoForm = match ? "$allocation:" + match.id : form + ":undo";
  const [undoReason, setUndoReason, retireUndoReason] = useRamInput(undoForm, "reason", "");
  const decide = useExecutionMutation(form, ["/finance/statement-imports/" + row.importId]);
  const undo = useExecutionMutation("$unmatch:" + (match?.id ?? row.id));
  const [error, setError] = useState("");
  const locked = decide.busy || undo.busy || !!decide.attempt || !!undo.attempt;
  const sent = useUnsavedForm(!locked && (!!reason || !!undoReason));

  const MATCHES = "/finance/reconciliation/matches";
  const asidePath = `/finance/reconciliation/rows/${row.id}/dismiss`;

  async function send(run: (saved: () => void) => Promise<unknown>, abandon: () => void, answer: LineAnswer) {
    setError("");
    let done = false;
    try {
      // The page closes as soon as the server said yes, before the lists are read again
      await run(() => {
        done = true;
        retireReason();
        retireSelected();
        retireUndoReason();
        sent();
        onDone(answer);
      });
    } catch (failure) {
      if (done) return;
      if (isRefused(failure)) abandon();
      setError(wordsOf(failure));
    }
  }
  const sendDecision = (path: string, payload: Record<string, unknown>, answer: LineAnswer) =>
    send((saved) => decide.execute(path, payload, "POST", saved), decide.abandon, answer);
  const sendUndo = (id: string, payload: Record<string, unknown>) =>
    send((saved) => undo.execute(`${MATCHES}/${id}/unmatch`, payload, "POST", saved), undo.abandon, "undo");

  return {
    reason,
    setReason,
    selected,
    setSelected: (id: string) => {
      if (!locked) setSelected(id);
    },
    undoReason,
    setUndoReason,
    busy: decide.busy || undo.busy,
    /** Sent, but no answer came. */
    unsure: (!!decide.attempt && !decide.busy) || (!!undo.attempt && !undo.busy),
    error,
    forgetError: () => setError(""),
    match: (expense: PaidExpense, why: string) =>
      sendDecision(
        MATCHES,
        {
          rowId: row.id,
          expectedRowVersion: row.version,
          expenseId: expense.id,
          expectedExpenseVersion: expense.version,
          reason: why,
        },
        "match",
      ),
    setAside: (why: string) =>
      sendDecision(asidePath, { expectedRowVersion: row.version, suggestionBasis, reason: why }, "aside"),
    undo: async (why: string) => {
      if (match) await sendUndo(match.id, { expectedVersion: match.version, reason: why });
    },
    tryAgain: async () => {
      if (decide.attempt)
        await sendDecision(
          decide.attempt.target?.path ?? MATCHES,
          decide.attempt.payload,
          decide.attempt.target?.path === asidePath ? "aside" : "match",
        );
      else if (undo.attempt && match) await sendUndo(match.id, undo.attempt.payload);
    },
  };
}
export type LineDecision = ReturnType<typeof useLineDecision>;

export function useLineHistory(rowId: string, enabled: boolean) {
  const read = useExecutionRead<Omit<ReconciliationHistory, "items"> & { items: Decision[] }>(
    `/finance/reconciliation/rows/${rowId}/history`,
    enabled,
  );
  return { decisions: read.data?.items, failed: !!read.error, reload: read.retry };
}

/** Shares the lines of one bank file. The window of the phone gets a copy, and the app deletes its own after it. */
export function useShareStatement(statement: StatementImport | undefined, onDone: () => void) {
  const { company } = useWorkspace();
  const guard = useExecutionGuard(JSON.stringify([statement?.id, statement?.version]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);

  async function share() {
    if (!statement || running.current) return;
    const stillCurrent = guard();
    const { generation } = client;
    const current = () => stillCurrent() && client.generation === generation;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const bytes = await client.requestStatementCsv(company, statement.id);
      if (!current()) return;
      const { shareDocument } = await import("../../../shareDocument");
      await shareDocument("statement.csv", bytes, current, {
        mimeType: "text/csv",
        UTI: "public.comma-separated-values-text",
        dialogTitle: "Share the bank file",
      });
      // The share page is another app, so the access is read again meanwhile. The file went out all the same
      onDone();
    } catch {
      if (current()) setError("The file could not be shared. Try again.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, error, share, forgetError: () => setError("") };
}
