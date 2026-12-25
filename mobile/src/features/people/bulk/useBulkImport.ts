// M11-T15.1: add many people from one Excel file or two CSV files: choose, check on the server, import. The server checks
// the files and gives the check a key; only that check can be imported. The files live in the memory of the page alone.
// After a lost answer the same import goes out again with the same key.
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import {
  peopleImportMaxBytes,
  peopleImportTemplates,
  type PeopleImportFile,
  type PeopleImportPreview,
  type PeopleImportResult,
} from "../../../../../shared/people/bulkImport";
import { client, NativeApiError } from "../../../client";
import { useExecutionGuard } from "../../../execution";
import { isLeader } from "../../../invitationRules";
import { usePeopleMutation, usePeopleResult } from "../../../people";
import { shareDocument } from "../../../shareDocument";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useUnsavedForm } from "../../shell/unsavedForm";

export type BulkFile = PeopleImportFile | "workbook";
export type PickedFile = { name: string; text: string; bytes: number };
export type PickedFiles = Partial<Record<BulkFile, PickedFile>>;

const problem = (code: string, message: string) => Object.assign(new Error(message), { code });

/** The numbers of a check. */
export function importNumbers(preview: PeopleImportPreview) {
  const count = (...actions: string[]) => preview.employees.filter(({ action }) => actions.includes(action)).length;
  const departments = preview.departments.filter((row) => !row.existingId).length;
  const replacements = count("replace_invite");
  const invitations = count("invite", "replace_invite");
  const assignments = count("assign_id", "assign_invitation_id");
  return { departments, replacements, invitations, assignments, changes: departments + invitations + assignments };
}

/** Clear words for what went wrong. */
export function importErrorText(error: unknown): string {
  const { status, code, message } = (error ?? {}) as { status?: unknown; code?: unknown; message?: unknown };
  switch (code) {
    case "excel_type":
      return "This is not an Excel file. Choose a file that ends with .xlsx.";
    case "csv_type":
      return "This is not a CSV file. Choose a file that ends with .csv.";
    case "too_big":
      return "The file is too big. It can have 256 KB at most, two CSV files together.";
    case "empty":
      return "This file is empty. Choose another one.";
    case "people_import_stale":
    case "version_conflict":
      return "Something changed in your company since the check. Check the file again.";
  }
  if (status === 429) return "You checked or imported too often. Try again in 15 minutes.";
  if (typeof status === "number" && (status === 0 || status >= 500)) return "Check your internet, then try again.";
  // An error of the phone itself has no code: its words are not for people
  return typeof message === "string" && message && (code || status) ? message : "It did not work. Try again.";
}

export function useBulkImport() {
  const w = useWorkspace();
  const action = usePeopleMutation("people-bulk-import");
  const captureReview = useExecutionGuard("people-bulk-import");
  const [files, setFiles] = useState<PickedFiles>({});
  const typed = Object.keys(files).length > 0;
  const sent = useUnsavedForm(typed);
  const [preview, setPreview] = useState<PeopleImportPreview>();
  const [result, setResult] = usePeopleResult<PeopleImportResult>();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const ready = w.foreground && !!w.work;
  const allowed = !!w.work?.peopleBulkImportEnabled && isLeader(w.work.me.role);
  const locked = busy || action.busy;
  const payload = files.workbook
    ? { staffWorkbook: files.workbook.text }
    : { departmentsCsv: files.departments?.text ?? "", employeesCsv: files.employees?.text ?? "" };

  // Android's system picker backgrounds Workspace. Retain authored selections
  // while that UI is open. The route remounts on a company or actor change.
  async function run(operation: (owned: () => boolean) => Promise<void>) {
    if (pending.current || locked || !ready || !allowed) return;
    pending.current = true;
    const owned = () => alive.current;
    setBusy(true);
    setError(null);
    try {
      await operation(owned);
    } catch (e) {
      if (owned()) setError(e);
    } finally {
      pending.current = false;
      if (owned()) setBusy(false);
    }
  }

  const choose = (kind: BulkFile, onChosen?: () => void) =>
    run(async (owned) => {
      const workbook = kind === "workbook";
      const picked = await DocumentPicker.getDocumentAsync({
        type: workbook
          ? ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]
          : [
              "text/csv",
              "text/comma-separated-values",
              "application/csv",
              "text/plain",
              "application/vnd.ms-excel",
            ],
        // Android grants access to the picked document URI. Expo Go's scoped
        // filesystem cannot read its shared picker cache directory.
        copyToCacheDirectory: Platform.OS !== "android",
        multiple: false,
      });
      if (picked.canceled) return;
      const asset = picked.assets[0];
      const file = new File(asset.uri);
      try {
        if (!owned()) return;
        const extension = workbook ? ".xlsx" : ".csv";
        if (!asset.name.toLowerCase().endsWith(extension))
          throw problem(workbook ? "excel_type" : "csv_type", `Choose a ${extension} file.`);
        const bytes = Math.max(file.size, asset.size ?? 0);
        const other = kind === "departments" ? files.employees : files.departments;
        if (workbook && bytes > peopleImportMaxBytes)
          throw problem("too_big", "The staff workbook must be no larger than 256 KiB.");
        if (!workbook && bytes + (other?.bytes ?? 0) > peopleImportMaxBytes)
          throw problem("too_big", "The combined CSV files must be no larger than 256 KiB.");
        const text = workbook ? await file.base64() : await file.text();
        if (!text) throw problem("empty", "Choose a file with data.");
        if (owned()) {
          setFiles((previous) => ({ ...previous, [kind]: { name: asset.name, text, bytes } }));
          setPreview(undefined);
          onChosen?.();
        }
      } finally {
        try {
          if (asset.uri.startsWith(Paths.cache.uri) && file.exists) file.delete();
        } catch {
          // OS-reclaimable cache.
        }
      }
    });

  function inspect() {
    const current = captureReview();
    return run(async () => {
      const answer = await client.request<PeopleImportPreview>(
        `/companies/${w.company}/people/import/preview`,
        "POST",
        payload,
      );
      if (current()) setPreview(answer);
    });
  }

  /** @param onSaved right after the answer, before a new access starts the page again */
  const apply = (onSaved?: (saved: PeopleImportResult) => void) =>
    run(async (owned) => {
      const submission =
        action.attempt?.payload ??
        (preview?.previewKey ? { ...payload, previewKey: preview.previewKey } : undefined);
      if (!submission) return;
      let done = false;
      try {
        await action.execute<PeopleImportResult>("/people/import/apply", submission, "POST", (saved) => {
          done = true;
          if (!owned()) return;
          sent();
          setFiles({});
          setPreview(undefined);
          setResult(saved);
          onSaved?.(saved);
        });
      } catch (e) {
        if (done) return; // imported: only the reading after it did not work
        if (owned() && e instanceof NativeApiError && e.status >= 400 && e.status < 500) {
          action.abandon();
          if (e.code === "people_import_stale" || e.code === "version_conflict") setPreview(undefined);
        }
        throw e;
      }
    });

  const share = (kind: PeopleImportFile) =>
    run((owned) =>
      shareDocument(`${kind}.csv`, peopleImportTemplates[kind], owned, {
        mimeType: "text/csv",
        UTI: "public.comma-separated-values-text",
        dialogTitle: `Share ${kind} template`,
      }),
    );

  return {
    ready,
    allowed,
    files,
    typed,
    preview,
    result,
    error,
    busy,
    locked,
    /** Sent, but no answer came. Only the same import can go out again. */
    unknown: action.attempt?.state === "unknown",
    choose,
    inspect,
    apply,
    share,
    /** Forgets the import that has no answer. */
    abandon: () => {
      action.abandon();
      setError(null);
    },
    /** Back to the files. */
    change: () => {
      setError(null);
      setPreview(undefined);
    },
    clear: () => {
      setFiles({});
      setPreview(undefined);
      setError(null);
    },
    /** Before the page closes. */
    discard: () => {
      setFiles({});
      setPreview(undefined);
      sent();
    },
  };
}
