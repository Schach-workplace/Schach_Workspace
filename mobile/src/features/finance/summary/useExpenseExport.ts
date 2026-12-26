// M5-T09.1 (G-FIN-C23, G-FIN-C24): makes the CSV file of the expenses that the person sees and gives it to the share
// window of the phone. Moved out of FinanceExport.tsx (short list) and FilteredLedgerExport.tsx (full list). Right
// before sharing, the server is asked again: rights and expenses must be the same as on the page. The file lies on the
// phone only while the share window is open (shareDocument deletes it).
import { useEffect, useMemo, useRef, useState } from "react";
import { detailedLedgerCsv } from "../../../../../shared/finance/ledgerCsv";
import { expenseCsv, type ExpenseExportRow } from "../../../../../shared/integrations/expenseCsv";
import { client } from "../../../client";
import { useExecutionGuard } from "../../../execution";
import { filterLedger, type LedgerFilters } from "../../../ledgerFilters";
import { readWorkPages, sameNativeReadBasis } from "../../../readScopes";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { NativeExpense, WorkData, WorkTask } from "../../shell/workspaceTypes";

export type ExportKind = "short" | "full";
export const SHORT_LIMIT = 100; // of the server

/** changed: an expense or the rights are not the same any more. The person must look again. */
export type ExportAnswer = "shared" | "changed" | "offline" | "refusedByPhone" | "failed";

const CSV = { mimeType: "text/csv", UTI: "public.comma-separated-values-text" } as const;

const versionsOf = (rows: readonly { id: string; version: number }[]) =>
  JSON.stringify(rows.map(({ id, version }) => [id, version]));

type Read = <T>(path: string, body?: unknown) => Promise<T>;
type Source = { read: Read; work: WorkData; rows: readonly NativeExpense[] };

/** null: something changed. */
async function shortFile({ read, work, rows }: Source): Promise<string | null> {
  const fresh = await read<{ rows: ExpenseExportRow[] }>(`/companies/${work.company.id}/finance/expense-export`, {
    expenses: rows.map(({ id, version }) => ({ id, expectedVersion: version })),
  });
  return versionsOf(fresh.rows) === versionsOf(rows) ? expenseCsv(fresh.rows) : null;
}

async function fullFile(
  { read, work, rows }: Source,
  shown: string,
  filters: LedgerFilters,
  userId: string,
): Promise<string | null> {
  const company = work.company.id;
  const bootstrap = `/companies/${encodeURIComponent(company)}/bootstrap`;
  const before = await read<WorkData>(bootstrap);
  if (before.financeScope !== work.financeScope || !sameNativeReadBasis(work, before)) return null;
  const expenses = await readWorkPages<NativeExpense>(read, company, "expenses");
  const fresh = filterLedger(expenses, filters, userId, before.company.fiscalYearStartMonth ?? 4);
  const tasks = fresh.some(({ taskId }) => taskId) ? await readWorkPages<WorkTask>(read, company, "tasks") : [];
  const after = await read<WorkData>(bootstrap);
  if (after.financeScope !== before.financeScope || !sameNativeReadBasis(before, after)) return null;
  const csv = detailedLedgerCsv(fresh, { ...after, tasks });
  return versionsOf(fresh) === versionsOf(rows) && csv === shown ? csv : null;
}

function answerOf(error: unknown): ExportAnswer {
  const { status } = (error ?? {}) as { status?: unknown };
  if (status === 0) return "offline";
  return status === 403 || status === 404 || status === 409 ? "changed" : "failed";
}

export function useExpenseExport({ open, kind, rows, filters }: {
  open: boolean;
  kind: ExportKind;
  rows: readonly NativeExpense[]; // what the page shows, with its filter
  filters: LedgerFilters;
}) {
  const { work, session } = useWorkspace();
  const guard = useExecutionGuard(JSON.stringify([work?.company.id, filters]));
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const shown = useMemo(
    () => (open && kind === "full" && work ? detailedLedgerCsv(rows, work) : ""),
    [open, kind, rows, work],
  );

  /** null: nothing was shared, and another person, company or page is open now. */
  async function share(): Promise<ExportAnswer | null> {
    if (pending.current || !work || !rows.length) return null;
    const controller = new AbortController();
    const current = guard();
    const generation = client.generation;
    const valid = () => current() && generation === client.generation && !controller.signal.aborted;
    const read: Read = (path, body) => {
      if (!valid()) throw Error("Company access changed.");
      return client.request(path, body === undefined ? "GET" : "POST", body, controller.signal);
    };
    pending.current = controller;
    setBusy(true);
    try {
      const source = { read, work, rows };
      const csv =
        kind === "short" ? await shortFile(source) : await fullFile(source, shown, filters, session?.user.id ?? "");
      if (!valid()) return null;
      if (csv === null) return "changed";
      const { shareDocument } = await import("../../../shareDocument");
      try {
        await shareDocument(kind === "short" ? "workspace-expenses.csv" : "workspace-expense-ledger.csv", csv, valid, {
          ...CSV,
          dialogTitle: "Share expenses",
        });
      } catch {
        return valid() ? "refusedByPhone" : null;
      }
      // Android: the share page is another app, so the app gives up its access and asks for it again. The file went out
      // all the same. The message card itself shows nothing to another person
      return "shared";
    } catch (error) {
      return valid() ? answerOf(error) : null;
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }

  return {
    /** Names the content of the file. The tick belongs to one content: any change takes it away. */
    basis: JSON.stringify([kind, versionsOf(rows), shown]),
    share,
    busy,
  };
}
