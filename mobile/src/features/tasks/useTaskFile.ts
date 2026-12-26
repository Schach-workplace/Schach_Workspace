// M4-T10.1: tasks as a table file (CSV). useShareTasks shares the shown tasks from the new list.
// useTaskFile holds the import, for the page TaskImport and for the old TaskCsv.
// The file itself is made by taskCsvModel.ts, the same as on the website.
import { randomUUID } from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { mergeExecutionPage } from "../../../../shared/business/pagination";
import {
  beginAttempt,
  businessKey,
  clearAttemptScope,
  markAttemptCommitted,
  readAttempt,
  retireAttempt,
  useBusinessAttempt,
} from "../../businessAttempts";
import { client, NativeApiError } from "../../client";
import { useExecutionRead, type ExecutionProject } from "../../execution";
import { useActionNotice, useFeedback } from "../../feedback";
import {
  createTaskCSVTemplate,
  exportTasksCSV,
  importRowErrors,
  maxTaskCsvBytes,
  parseTaskCSV,
  type TaskCsvDirectory,
  type TaskCsvTask,
  type TaskImportRow,
} from "../../taskCsvModel";
import { companyDate } from "../../workDates";
// Not from WorkspaceProvider: businessAttempts.ts uses this name for the same data
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkData } from "../shell/workspaceTypes";

// Writes the CSV to a private per-share cache folder, hands that exact file to
// the OS share sheet and always removes the folder afterwards.
async function shareCsv(fileName: string, text: string, current: () => boolean) {
  if (!(await Sharing.isAvailableAsync())) throw Error("Sharing is unavailable on this device.");
  if (!current()) throw Error("Company access changed. Refresh before sharing.");
  const folder = new Directory(Paths.cache, "task-csv-" + randomUUID());
  try {
    folder.create();
    const file = new File(folder, fileName);
    file.create();
    file.write(text);
    await Sharing.shareAsync(file.uri, {
      mimeType: "text/csv",
      UTI: "public.comma-separated-values-text",
      dialogTitle: "Share tasks CSV",
    });
  } finally {
    try {
      if (folder.exists) folder.delete();
    } catch {
      // Cache is OS-reclaimable; a failed cleanup must not mask the result.
    }
  }
}

const zoneOf = (work: WorkData | null) => work?.company.timezone || "UTC";
const directoryOf = (work: WorkData, projects: ExecutionProject[]): TaskCsvDirectory => ({
  me: work.me,
  company: { timezone: zoneOf(work) },
  people: work.people,
  departments: work.departments,
  projects,
});
const shareTasks = (tasks: TaskCsvTask[], directory: TaskCsvDirectory, current: () => boolean) =>
  shareCsv(
    `workspace-tasks-${companyDate(new Date(), directory.company.timezone)}.csv`,
    exportTasksCSV(tasks, directory),
    current,
  );

/** All projects that this person may read now. Their names go into the file. */
async function readProjects(company: string, current: () => boolean): Promise<ExecutionProject[]> {
  const path = `/companies/${encodeURIComponent(company)}/projects`;
  type Page = { projects: ExecutionProject[]; nextCursor?: string };
  const all = await client.request<Page>(path);
  const seen = new Set<string>();
  for (let cursor = all.nextCursor; cursor && !seen.has(cursor) && current(); ) {
    seen.add(cursor);
    const next = await client.request<Page>(`${path}?cursor=${encodeURIComponent(cursor)}`);
    mergeExecutionPage(all, next);
    cursor = next.nextCursor;
  }
  return all.projects;
}

/** True until the page closes. */
function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}

/** No error: it stopped because the company or the access changed, or a file is on its way already. */
export type ShareTasksResult = { shared: true } | { shared: false; error?: unknown };

/** "Share this list as a file", for every role. */
export function useShareTasks() {
  const { work, company } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useAlive();

  /**
   * The share page is another app. Meanwhile this page can go away and come back, and then it no longer knows that it
   * waited. So `beforePage` runs just before: the menu closes there.
   */
  async function share(tasks: TaskCsvTask[], beforePage?: () => void): Promise<ShareTasksResult> {
    if (pending.current || !work) return { shared: false };
    pending.current = true;
    setBusy(true);
    const generation = client.generation;
    const current = () => alive.current && generation === client.generation;
    try {
      const projects = await readProjects(company, current);
      if (!current()) return { shared: false };
      beforePage?.();
      await shareTasks(tasks, directoryOf(work, projects), current);
      return { shared: true };
    } catch (error) {
      return current() ? { shared: false, error } : { shared: false };
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return { busy, share };
}

// Mirrors the browser Tasks page CSV controls: export of the shown tasks for
// every role; template + preview + explicit confirm import for non-viewers,
// using the same frozen `task-import` attempt and `/tasks/import` body.
export function useTaskFile(tasks: TaskCsvTask[]) {
  const w = useWorkspace();
  const feedback = useFeedback();
  const business = useBusinessAttempt<{ rows: TaskImportRow[] }>("task-import");
  const editable = !!w.work && w.work.me.role !== "viewer";
  const projects = useExecutionRead<{ projects: ExecutionProject[] }>("/projects", !!w.work);
  const [rows, setRows] = useState<TaskImportRow[]>(() => business.attempt?.payload.rows ?? []);
  const [error, setError] = useState("");
  const [rowErrors, setRowErrors] = useState<string[]>([]);
  const [notice, setNotice] = useActionNotice();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const alive = useAlive();
  const directory =
    w.work && projects.ready && projects.data ? directoryOf(w.work, projects.data.projects) : undefined;
  const scope = useRef("");
  useLayoutEffect(() => {
    scope.current = JSON.stringify(business.scope);
  });

  // Each async step is bound to the account/company generation it started in.
  async function guarded(step: (current: () => boolean) => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setRowErrors([]);
    setNotice("");
    const generation = client.generation;
    const current = () => alive.current && generation === client.generation;
    try {
      await step(current);
    } catch (e) {
      if (e instanceof NativeApiError && [401, 403, 404].includes(e.status)) clearAttemptScope(business.scope);
      if (alive.current) {
        const message = e instanceof Error ? e.message : "CSV action failed.";
        setError(message);
        if (current()) feedback(message, "error");
        setRowErrors(importRowErrors(e));
      }
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const exportShown = () =>
    guarded(async (current) => {
      if (!directory) return;
      await shareTasks(tasks, directory, current);
      // The share page is another app too. The file went out all the same
      if (alive.current) setNotice(`Exported ${tasks.length} tasks.`);
    });
  const shareTemplate = () =>
    guarded(async (current) => {
      if (!directory || !editable) return;
      await shareCsv("workspace-task-template.csv", createTaskCSVTemplate(directory), current);
    });
  const choose = () =>
    guarded(async () => {
      // Asked anew: an import that was refused can be given up in the same tap
      if (!directory || !editable || readAttempt(business.scope)) return;
      setRows([]);
      // The file chooser is another app, so the access is read again meanwhile. The same person in the same company
      // still gets the file. The server checks each row before it adds anything
      const mine = JSON.stringify(business.scope);
      const same = () => alive.current && scope.current === mine;
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["text/csv", "text/comma-separated-values", "application/csv", "text/plain"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled) return;
      const asset = picked.assets[0];
      const file = new File(asset.uri);
      try {
        if (!same()) return;
        if ((asset.size ?? 0) > maxTaskCsvBytes) throw new Error("Choose a CSV smaller than 2 MB.");
        let text = "";
        try {
          text = await file.text();
        } catch {
          throw new Error("This file could not be read. Choose it again.");
        }
        if (!same()) return;
        setRows(parseTaskCSV(text, directory));
      } finally {
        // Remove the picker's private cache copy once it has been read.
        try {
          if (asset.uri.startsWith(Paths.cache.uri) && file.exists) file.delete();
        } catch {
          // OS-reclaimable cache; ignore.
        }
      }
    });
  const confirmImport = () =>
    guarded(async (current) => {
      if (!editable || (!rows.length && !business.attempt)) return;
      const attempt = beginAttempt(business.scope, business.attempt?.payload ?? { rows }, businessKey(), {
        path: "/tasks/import",
        method: "POST",
      });
      let created = attempt.result?.ids.length ?? attempt.payload.rows.length;
      if (attempt.state !== "committed") {
        const result = await client.request<{ ok: boolean; created: number; ids: string[] }>(
          `/companies/${w.company}/tasks/import`,
          "POST",
          { ...attempt.payload, retryKey: attempt.retryKey },
        );
        if (!current()) return;
        markAttemptCommitted(business.scope, attempt.retryKey, { ids: result.ids ?? [] });
        created = result.created ?? result.ids?.length ?? created;
      }
      retireAttempt(business.scope, attempt.retryKey);
      setRows([]);
      setNotice(`Imported ${created} tasks.`);
      await w.refresh("tasks");
    });
  /** Forgets an import without an answer. Its tasks may exist. */
  const abandon = () => {
    if (pending.current) return;
    clearAttemptScope(business.scope);
    setError("");
    setRowErrors([]);
    setRows([]);
  };

  return {
    editable,
    projects,
    /** The projects are read: the file can be made or checked. */
    ready: !!directory,
    /** The rows to import: chosen now, or of an import without an answer. */
    rows: business.attempt?.payload.rows ?? rows,
    canImport: !!rows.length || !!business.attempt,
    unanswered: !!business.attempt,
    error,
    rowErrors,
    notice,
    busy,
    /** Closing in the middle of a step would lose its result. */
    working: () => pending.current,
    exportShown,
    shareTemplate,
    choose,
    confirmImport,
    abandon,
  };
}
