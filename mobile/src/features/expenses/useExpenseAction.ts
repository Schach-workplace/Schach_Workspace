// M5-T03.3: sends one decision about an expense, once. The server has no retry key for a decision: the version
// protects it, because the server takes only one decision for each version. When the answer gets lost, the app
// reads the expense again before it says anything, and it never sends a second decision by itself (G-FIN-D07).
import { useRef, useState } from "react";
import { client, NativeApiError } from "../../client";
import { isRefused, notAvailableText } from "../shell/accessRule";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { NativeExpense } from "../shell/workspaceTypes";
import { expenseRights, mayDo, missingForDecision, type DecisionInput, type ExpenseAction } from "./expenseRules";
import { readExpense, type ExpenseDetail } from "./useExpense";

export type ExpenseResult =
  /** It is saved. refreshed false: only the lists of the app are still old. */
  | { kind: "done"; action: ExpenseAction; refreshed: true }
  | { kind: "done"; action: ExpenseAction; refreshed: false; error: unknown }
  /** The server said no. Nothing was changed. */
  | { kind: "refused"; error: unknown }
  /** Somebody else was faster. detail: the expense as it is now, when it could be read. */
  | { kind: "conflict"; error: unknown; detail?: ExpenseDetail }
  /** No answer came. The expense was read again and is as before. */
  | { kind: "unchanged"; error: unknown; detail: ExpenseDetail }
  /** No answer came. The expense was read again, and it was changed by somebody else or by more than this. */
  | { kind: "changed"; error: unknown; detail: ExpenseDetail }
  /** No answer came and the expense cannot be read. The next press looks first and sends nothing. */
  | { kind: "unknown"; error: unknown }
  /** Nothing to say: a second tap, no right, something missing, or the company is not open any more. */
  | { kind: "nothing" };

type Sent = { action: ExpenseAction; version: number };

const codeOf = (error: unknown) => (error ?? {}) as { status?: unknown; code?: unknown };
// Status 0 is what the client gives without an answer. A server that broke down may have saved it before.
const answerLost = (error: unknown) => {
  const { status } = codeOf(error);
  return typeof status !== "number" || status === 0 || status >= 500;
};
const isConflict = (error: unknown) => {
  const { status, code } = codeOf(error);
  return status === 409 && code === "version_conflict";
};

/** Is the expense changed by exactly this decision of this person? */
function isSaved(sent: Sent, { expense, financeEvents }: ExpenseDetail, me: string | undefined): boolean {
  if (!me || expense.version !== sent.version + 1) return false;
  switch (sent.action) {
    case "approve":
      return expense.status === "approved" && expense.reviewedBy === me;
    case "reject":
      return expense.status === "rejected" && expense.reviewedBy === me;
    case "pay":
      return expense.status === "paid" && expense.paidBy === me;
    case "submit":
      return expense.status === "submitted" && expense.createdBy === me;
    case "withdraw":
      return expense.status === "draft" && expense.createdBy === me;
    case "void":
      // The expense does not say who cancelled it, its history does
      return (
        expense.status === "void" &&
        !!financeEvents?.some((event) => event.action === "expense_voided" && event.userId === me)
      );
  }
}

export function useExpenseAction(expense: NativeExpense) {
  const w = useWorkspace();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const lost = useRef<(Sent & { error: unknown }) | null>(null);
  const rights = expenseRights(expense, w.work?.me);

  async function finish(action: ExpenseAction, onSaved?: () => void): Promise<ExpenseResult> {
    lost.current = null;
    onSaved?.();
    try {
      await w.refresh("finance");
      return { kind: "done", action, refreshed: true };
    } catch (error) {
      return { kind: "done", action, refreshed: false, error };
    }
  }

  async function look(sent: Sent, error: unknown, generation: number, onSaved?: () => void): Promise<ExpenseResult> {
    let detail: ExpenseDetail | undefined;
    try {
      detail = await readExpense(w.company, expense.id);
    } catch (refusal) {
      // Gone for this person: the page must drop it. Every other failure is said below
      if (client.generation === generation && isRefused(refusal)) {
        lost.current = null;
        return { kind: "refused", error: new NativeApiError(404, "not_found", notAvailableText) };
      }
    }
    // Another company or person, or the app was away: the page reads the expense anew by itself
    if (client.generation !== generation) return { kind: "nothing" };
    if (!detail) {
      if (isConflict(error)) return { kind: "conflict", error };
      lost.current = { ...sent, error };
      return { kind: "unknown", error };
    }
    lost.current = null;
    if (isSaved(sent, detail, w.work?.me.id)) return finish(sent.action, onSaved);
    if (isConflict(error)) return { kind: "conflict", error, detail };
    return { kind: detail.expense.version === sent.version ? "unchanged" : "changed", error, detail };
  }

  /** @param onSaved right after the server said yes, before the lists are read again: close the page. */
  async function decide(action: ExpenseAction, input: DecisionInput, onSaved?: () => void): Promise<ExpenseResult> {
    if (pending.current) return { kind: "nothing" };
    const generation = client.generation;
    const before = lost.current;
    const looksFirst = before?.version === expense.version;
    if (!looksFirst && (!mayDo(action, rights) || missingForDecision(action, input))) return { kind: "nothing" };
    pending.current = true;
    setBusy(true);
    try {
      if (before && looksFirst) return await look(before, before.error, generation, onSaved);
      const sent: Sent = { action, version: expense.version };
      try {
        await client.request(`/companies/${w.company}/expenses/${expense.id}/transition`, "POST", {
          version: sent.version,
          action,
          note: input.note ?? "",
          overrideReason: action === "approve" ? (input.overrideReason ?? "") : "",
          ...(action === "pay"
            ? {
                paidDate: input.paidDate,
                paymentMethod: input.paymentMethod,
                paymentReference: input.paymentReference,
              }
            : {}),
        });
      } catch (error) {
        if (client.generation !== generation) return { kind: "nothing" };
        if (isConflict(error) || answerLost(error)) return await look(sent, error, generation, onSaved);
        return { kind: "refused", error };
      }
      return await finish(action, onSaved);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  /**
   * Takes a receipt away from a draft. Not together with a decision.
   * @param ask the question to the person; false keeps the receipt.
   * @returns the sentence of a failure, or "".
   */
  async function removeReceipt(
    receiptId: string,
    ask: () => Promise<boolean>,
    onRemoved: () => void,
  ): Promise<string> {
    if (pending.current || !rights.canRemoveReceipts) return "";
    const generation = client.generation;
    if (!(await ask())) return "";
    if (pending.current || client.generation !== generation) return "";
    pending.current = true;
    setBusy(true);
    try {
      await client.request(`/companies/${w.company}/expenses/${expense.id}/receipts/${receiptId}`, "DELETE");
      if (client.generation !== generation) return "";
      onRemoved();
      await w.refresh("finance");
      return "";
    } catch (error) {
      if (client.generation !== generation) return "";
      return error instanceof Error ? error.message : "Unable to remove this receipt.";
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return { rights, busy, decide, removeReceipt };
}
