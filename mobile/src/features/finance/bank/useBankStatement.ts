// M5-T11.1: one bank file: how its columns are read, the check of all rows, and bringing it in. No look.
// The words of the file are only in the memory of the open page. The choices stay in the memory of the app.
import { useEffect, useState } from "react";
import {
  blankStatementMapping,
  statementMapping,
  type FinanceIntake,
  type StatementMappingChoices,
  type StatementPreview,
} from "../../../../../shared/finance/assistanceIntent";
import { client } from "../../../client";
import { useExecutionMutation, useExecutionRead } from "../../../execution";
import { useRamInput } from "../../../ramInput";
import { useUnsavedForm } from "../../shell/unsavedForm";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { fileProblem } from "../receipts/useFileIntake";
import { useKept } from "../receipts/useKept";
import { firstRows, guessDelimiter, mappingProblems, type Delimiter, type MappingKey } from "./bankFile";

const SHOWN_ROWS = 4;
const statusOf = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : 0;
};
const isRefused = (error: unknown) => statusOf(error) >= 400 && statusOf(error) < 500;

/** The words of the file, to show its first rows. "" when they cannot be read: then the columns have only numbers. */
function useFileWords(intakeId: string): { words: string; ready: boolean } {
  const { company } = useWorkspace();
  const [words, setWords] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const stop = new AbortController();
    const { generation } = client;
    fetch(`${client.endpoint}/api/companies/${company}/finance/intakes/${intakeId}/download`, {
      headers: { Authorization: "Bearer " + client.token },
      signal: stop.signal,
    })
      .then((answer) => (answer.ok ? answer.text() : ""))
      .catch(() => "")
      .then((value) => {
        if (live && generation === client.generation) setWords(value);
      });
    return () => {
      live = false;
      stop.abort();
    };
  }, [company, intakeId]);
  return { words: words ?? "", ready: words !== null };
}

export function useBankStatement(intake: FinanceIntake, onBroughtIn: (importId: string) => void) {
  const { id } = intake;
  const form = "$statement-map:" + id;
  const [stored, setStored] = useRamInput(form, "mapping", blankStatementMapping);
  const [previewId, setPreviewId] = useRamInput(form, "preview", "");
  const [confirmed, setConfirmed] = useRamInput(form, "confirmed", false);
  const [reason, setReason] = useRamInput(form, "reason", "");
  const [pages, setPages] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [usedBefore, setUsedBefore] = useState(false);

  const file = useFileWords(id);
  const choices: StatementMappingChoices = {
    ...stored,
    delimiter: stored.delimiter || (file.words ? guessDelimiter(file.words) : ""),
  };
  const rows = file.words && choices.delimiter ? firstRows(file.words, choices.delimiter as Delimiter, SHOWN_ROWS) : [];
  const columns = Math.max(0, ...rows.map((row) => row.length));

  const check = useExecutionMutation("$statement-preview:" + id, ["/finance/intakes/" + id]);
  const previewPath = "/finance/statement-previews/" + previewId;
  const bring = useExecutionMutation("$statement-import:" + previewId, [previewPath]);
  const read = useExecutionRead<StatementPreview>(
    `${previewPath}?cursor=${encodeURIComponent(pages.at(-1) ?? "")}`,
    !!previewId,
  );
  const kept = useKept(read);
  // The rows of the mapping before must not stand beside the new one
  const preview = previewId && kept?.preview.id === previewId ? kept : undefined;
  const locked = check.busy || !!check.attempt || bring.busy || !!bring.attempt;
  const sent = useUnsavedForm(
    !locked && (JSON.stringify(stored) !== JSON.stringify(blankStatementMapping()) || !!reason),
  );

  const forgetCheck = () => {
    setPreviewId("");
    setConfirmed(false);
    setPages([]);
    setUsedBefore(false);
    setError("");
  };

  async function look() {
    if (check.busy || bring.busy || bring.attempt) return;
    setError("");
    const payload = check.attempt?.payload ?? {
      intakeId: id,
      expectedIntakeVersion: intake.version,
      mapping: statementMapping(choices),
    };
    try {
      await check.execute<{ preview: { id: string } }>("/finance/statement-previews", payload, "POST", (answer) => {
        setPages([]);
        setConfirmed(false);
        setPreviewId(answer.preview.id);
      });
    } catch (failure) {
      if (isRefused(failure)) {
        check.abandon();
        setError("The server could not read the file like this. Look at the columns, then try again.");
      } else setError(fileProblem(failure).text);
    }
  }

  async function bringIn(why = reason) {
    if (bring.busy || (!bring.attempt && (!preview || !confirmed))) return;
    setError("");
    const payload = bring.attempt?.payload ?? {
      expectedPreviewRevision: preview?.preview.revision,
      ...(why.trim() ? { duplicateReason: why.trim() } : {}),
    };
    try {
      await bring.execute<{ id: string }>(previewPath + "/import", payload, "POST", (answer) => {
        setUsedBefore(false);
        sent();
        onBroughtIn(answer.id);
      });
    } catch (failure) {
      if (!isRefused(failure)) {
        setError(fileProblem(failure).text);
        return;
      }
      bring.abandon();
      if (/previously imported/i.test(failure instanceof Error ? failure.message : "")) setUsedBefore(true);
      else setError("The file was not brought in. Check the rows again.");
    }
  }

  return {
    choices,
    rows,
    columns,
    fileReady: file.ready,
    problems: mappingProblems(choices, columns || undefined),
    set: (key: MappingKey, value: string) => {
      if (locked) return;
      setStored((old) => ({ ...old, [key]: value }));
      forgetCheck();
    },
    /** Step 2 is open: the server read all rows, or an answer is still missing. */
    checked: !!previewId,
    preview,
    previewDenied: !!previewId && !!read.denied,
    previewFailed: !!previewId && !!read.error && !read.denied,
    reloadPreview: read.retry,
    page: pages.length + 1,
    nextPage: () => {
      const cursor = preview?.nextPageCursor;
      if (cursor && preview?.hasMore) setPages((old) => (old.at(-1) === cursor ? old : [...old, cursor]));
    },
    previousPage: () => setPages((old) => old.slice(0, -1)),
    backToColumns: () => {
      if (!locked) forgetCheck();
    },
    confirmed,
    setConfirmed: (on: boolean) => {
      if (!locked) setConfirmed(on);
    },
    reason,
    setReason,
    /** The server knows this file: it takes it again only with a reason. */
    usedBefore,
    checking: check.busy,
    checkUnsure: !!check.attempt && !check.busy,
    bringing: bring.busy,
    /** Sent, but no answer came. Only exactly the same is sent again. */
    unsure: !!bring.attempt && !bring.busy,
    error,
    look,
    bringIn,
  };
}
export type BankStatement = ReturnType<typeof useBankStatement>;
