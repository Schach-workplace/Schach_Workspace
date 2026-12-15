import { useEffect, useMemo, useRef, useState } from "react";
import { detailedLedgerCsv } from "../../shared/finance/ledgerCsv";
import { client } from "./client";
import { Action, Sheet } from "./ConnectUI";
import { useExecutionGuard } from "./execution";
import { StatusNotice } from "./MobileUI";
import { readWorkPages, sameNativeReadBasis } from "./readScopes";
import type { NativeExpense, WorkData, WorkTask } from "./Workspace";

import { filterLedger, type LedgerFilters } from "./ledgerFilters";

function versions(rows: readonly NativeExpense[]) {
  return JSON.stringify(rows.map(({ id, version }) => [id, version]));
}

export default function FilteredLedgerExport({
  work,
  rows,
  filters,
  userId,
  onClose,
}: {
  work: WorkData;
  rows: NativeExpense[];
  filters: LedgerFilters;
  userId: string;
  onClose: () => void;
}) {
  const company = work.company.id;
  const guard = useExecutionGuard(JSON.stringify([company, filters]));
  const displayedCsv = useMemo(() => detailedLedgerCsv(rows, work), [rows, work]);
  const displayedVersions = versions(rows);
  const [review, setReview] = useState<{ csv: string; versions: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const confirmed = review?.csv === displayedCsv && review.versions === displayedVersions;

  async function share() {
    if (!confirmed || !rows.length || pending.current) return;
    const controller = new AbortController();
    const current = guard();
    const generation = client.generation;
    const valid = () => current() && generation === client.generation && !controller.signal.aborted;
    pending.current = controller;
    setBusy(true);
    setError("");
    const read = <T,>(path: string) => {
      if (!valid()) throw Error("Company access changed.");
      return client.request<T>(path, "GET", undefined, controller.signal);
    };
    try {
      const bootstrapPath = `/companies/${encodeURIComponent(company)}/bootstrap`;
      const before = await read<WorkData>(bootstrapPath);
      if (before.financeScope !== work.financeScope || !sameNativeReadBasis(work, before))
        throw Error("Finance access changed. Reopen the ledger before exporting.");
      const expenses = await readWorkPages<NativeExpense>(read, company, "expenses");
      const freshRows = filterLedger(expenses, filters, userId, before.company.fiscalYearStartMonth ?? 4);
      const tasks = freshRows.some((expense) => expense.taskId)
        ? await readWorkPages<WorkTask>(read, company, "tasks")
        : [];
      const after = await read<WorkData>(bootstrapPath);
      if (!valid()) return;
      if (!sameNativeReadBasis(before, after) || after.financeScope !== before.financeScope)
        throw Error("Finance access changed. Reopen the ledger before exporting.");
      const freshCsv = detailedLedgerCsv(freshRows, { ...after, tasks });
      if (versions(freshRows) !== displayedVersions || freshCsv !== displayedCsv)
        throw Error("The ledger changed. Close this preview and review the refreshed expenses.");
      const { shareDocument } = await import("./shareDocument");
      await shareDocument("workspace-expense-ledger.csv", freshCsv, valid, {
        mimeType: "text/csv",
        UTI: "public.comma-separated-values-text",
        dialogTitle: "Share detailed expense ledger",
      });
      if (valid()) onClose();
    } catch (e) {
      if (current()) {
        setReview(null);
        setError(e instanceof Error ? e.message : "Unable to export the ledger.");
      }
    } finally {
      pending.current = null;
      if (current()) setBusy(false);
    }
  }

  return (
    <Sheet title="Review detailed ledger export" onClose={onClose} busy={busy}>
      <StatusNotice>
        {rows.length === 1 ? "1 expense matches" : `${rows.length} expenses match`} your current filters. The CSV includes business purposes,
        receipt exceptions, approval notes and payment references.
      </StatusNotice>
      <StatusNotice>Anyone you share the file with can keep a copy outside Workspace.</StatusNotice>
      <Action title="I reviewed the matching expenses and sharing audience" selected={confirmed}
        disabled={!rows.length || busy} onPress={() => setReview(confirmed ? null : {
          csv: displayedCsv,
          versions: displayedVersions,
        })} />
      <Action title="Share detailed ledger CSV" primary disabled={!confirmed} busy={busy}
        onPress={() => void share()} />
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
    </Sheet>
  );
}
