import { useRef, useState } from "react";
import type { StatementImport } from "../../shared/finance/assistanceIntent";
import { Action } from "./ConnectUI";
import { client } from "./client";
import { useExecutionGuard } from "./execution";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";

export default function StatementFileExport({
  company,
  statement,
}: {
  company: string;
  statement: StatementImport;
}) {
  const guard = useExecutionGuard(JSON.stringify([statement.id, statement.version]));
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);

  async function share() {
    if (!confirmed || running.current) return;
    const stillCurrent = guard();
    const generation = client.generation;
    const current = () => stillCurrent() && client.generation === generation;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const bytes = await client.requestStatementCsv(company, statement.id);
      if (!current()) return;
      const { shareDocument } = await import("./shareDocument");
      await shareDocument("statement.csv", bytes, current, {
        mimeType: "text/csv",
        UTI: "public.comma-separated-values-text",
        dialogTitle: "Share imported statement",
      });
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : "Unable to export the statement.");
    } finally {
      running.current = false;
      if (stillCurrent()) {
        setBusy(false);
        setConfirmed(false);
      }
    }
  }

  return (
    <Surface>
      <SectionHeading
        title="Export this statement"
        description={`${statement.rowCount} imported ${statement.rowCount === 1 ? "record" : "records"} with dates, amounts, references and descriptions.`}
      />
      <StatusNotice>Anyone you share the file with can keep a copy outside Workspace.</StatusNotice>
      <Action
        title="I reviewed the statement and its sharing audience"
        disabled={busy}
        selected={confirmed}
        onPress={() => setConfirmed(!confirmed)}
      />
      <Action
        title="Share statement CSV"
        primary
        disabled={!confirmed}
        busy={busy}
        onPress={() => void share()}
      />
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
    </Surface>
  );
}
