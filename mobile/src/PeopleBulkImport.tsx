import { useEffect, useRef, useState } from "react";
import { FlatList, Platform } from "react-native";
import { Text, Box } from "./GluestackUI";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import {
  peopleImportEmployeeActions,
  peopleImportMaxBytes,
  peopleImportTemplates,
  type PeopleImportFile,
  type PeopleImportPreview,
  type PeopleImportResult,
} from "../../shared/people/bulkImport";
import { workspaceRoleLabels } from "../../shared/workspaceNavigation";
import { client, NativeApiError } from "./client";
import { Action, ui } from "./ConnectUI";
import { copy } from "./copy";
import { useExecutionGuard } from "./execution";
import { useActionNotice } from "./feedback";
import {
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
} from "./MobileUI";
import { usePeopleMutation, usePeopleResult } from "./people";
import Page from "./PeoplePage";
import { shareDocument } from "./shareDocument";
import { useWorkspace } from "./Workspace";
import { useUnsavedForm } from "./features/shell/unsavedForm";

const fileTitles = { departments: "Departments", employees: "Employees" };
type PickedFiles = Partial<
  Record<PeopleImportFile | "workbook", { name: string; text: string; bytes: number }>
>;

export default function PeopleBulkImport() {
  const w = useWorkspace();
  const action = usePeopleMutation("people-bulk-import");
  const captureReview = useExecutionGuard("people-bulk-import");
  const [files, setFiles] = useState<PickedFiles>({});
  const sent = useUnsavedForm(Object.keys(files).length > 0);
  const [preview, setPreview] = useState<PeopleImportPreview>();
  const [result, setResult] = usePeopleResult<PeopleImportResult>();
  const [notice, setNotice] = useActionNotice();
  const [error, setError] = useState("");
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
  const allowed =
    w.work?.peopleBulkImportEnabled &&
    ["founder", "ceo", "admin"].includes(w.work.me.role);
  const unknown = action.attempt?.state === "unknown";
  const locked = busy || action.busy;
  const payload = files.workbook ? { staffWorkbook: files.workbook.text } : {
    departmentsCsv: files.departments?.text ?? "",
    employeesCsv: files.employees?.text ?? "",
  };

  // Android's system picker backgrounds Workspace. Retain authored selections
  // while that UI is open. The route remounts on a company or actor change.
  async function run(operation: (owned: () => boolean) => Promise<void>) {
    if (pending.current || locked || !ready || !allowed) return;
    pending.current = true;
    const owned = () => alive.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation(owned);
    } catch (e) {
      if (owned())
        setError(e instanceof Error ? e.message : "CSV action failed.");
    } finally {
      pending.current = false;
      if (owned()) setBusy(false);
    }
  }

  function choose(kind: PeopleImportFile | "workbook") {
    void run(async (owned) => {
      const workbook = kind === "workbook";
      const picked = await DocumentPicker.getDocumentAsync({
        type: workbook ? ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"] : [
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
          throw Error(`Choose a ${extension} file.`);
        const bytes = Math.max(file.size, asset.size ?? 0);
        const other =
          kind === "departments" ? files.employees : files.departments;
        if (workbook && bytes > peopleImportMaxBytes)
          throw Error("The staff workbook must be no larger than 256 KiB.");
        if (!workbook && bytes + (other?.bytes ?? 0) > peopleImportMaxBytes)
          throw Error("The combined CSV files must be no larger than 256 KiB.");
        const text = workbook ? await file.base64() : await file.text();
        if (!text) throw Error("Choose a file with data.");
        if (owned()) {
          setFiles((previous) => ({
            ...previous,
            [kind]: { name: asset.name, text, bytes },
          }));
          setPreview(undefined);
          setNotice(workbook ? "Staff workbook selected." : `${fileTitles[kind]} CSV selected.`);
        }
      } finally {
        try {
          if (asset.uri.startsWith(Paths.cache.uri) && file.exists)
            file.delete();
        } catch {
          // OS-reclaimable cache.
        }
      }
    });
  }

  function inspect() {
    const current = captureReview();
    void run(async () => {
      const result = await client.request<PeopleImportPreview>(
        `/companies/${w.company}/people/import/preview`,
        "POST",
        payload,
      );
      if (current()) setPreview(result);
    });
  }

  function apply() {
    void run(async (owned) => {
      const submission =
        action.attempt?.payload ??
        (preview?.previewKey
          ? { ...payload, previewKey: preview.previewKey }
          : undefined);
      if (!submission) return;
      try {
        await action.execute<PeopleImportResult>(
          "/people/import/apply",
          submission,
          "POST",
          (saved) => {
            if (!owned()) return;
            sent();
            setFiles({});
            setPreview(undefined);
            setResult(saved);
          },
        );
      } catch (e) {
        if (
          owned() &&
          e instanceof NativeApiError &&
          e.status >= 400 &&
          e.status < 500
        ) {
          action.abandon();
          if (e.code === "people_import_stale" || e.code === "version_conflict")
            setPreview(undefined);
        }
        throw e;
      }
    });
  }

  const heading = (
    <ScreenHeading
      title="Bulk import"
      description="Upload departments, employees, or both."
    />
  );
  if (!ready || !allowed)
    return (
      <Page>
        {heading}
        <StatusNotice>
          {ready
            ? "Bulk import is unavailable in this workspace."
            : "Checking company access…"}
        </StatusNotice>
      </Page>
    );

  if (result || unknown)
    return (
      <Page>
        {heading}
        {result ? (
          <StatusNotice tone="success">
            Import complete. Departments created: {result.departmentsCreated}.
            Employee invitations queued: {result.invitationsQueued}.
            {result.employeeIdsAssigned !== undefined && ` Employee IDs assigned: ${result.employeeIdsAssigned}.`}
          </StatusNotice>
        ) : (
          <>
            <StatusNotice>
              {locked
                ? "Checking import result…"
                : "The import result is unknown. Retry the same submission to check its outcome."}
            </StatusNotice>
            {!locked && <Action title="Retry import" primary onPress={apply} />}
          </>
        )}
        {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      </Page>
    );

  if (preview) {
    const departments = preview.departments.filter(
      (row) => !row.existingId,
    ).length;
    const replacements = preview.employees.filter((row) => row.action === "replace_invite").length;
    const invitations = replacements + preview.employees.filter(
      (row) => row.action === "invite",
    ).length;
    const assignments = preview.employees.filter((row) =>
      row.action === "assign_id" || row.action === "assign_invitation_id").length;
    const changes = departments + invitations + assignments;
    const rows = [
      ...preview.issues.map((row) => ({
        key: `issue:${row.file}:${row.row}`,
        title: `${fileTitles[row.file]} row ${row.row}`,
        detail: row.message,
        issue: true,
      })),
      ...preview.departments.map((row) => ({
        key: `department:${row.row}`,
        title: row.name,
        detail: row.existingId
          ? "Use existing department"
          : ["Create department", row.color, row.description]
              .filter(Boolean)
              .join(" · "),
        issue: false,
      })),
      ...preview.employees.map((row) => ({
        key: `employee:${row.row}`,
        title: [row.name, row.email].filter(Boolean).join(" · ") || `Employee row ${row.row}`,
        detail:
          [
            peopleImportEmployeeActions[row.action],
            row.employeeId && (row.previousEmployeeId && row.previousEmployeeId !== row.employeeId
              ? `ID ${row.previousEmployeeId} → ${row.employeeId}` : `Employee ID ${row.employeeId}`),
            ...(row.action === "invite" || row.action === "replace_invite" ? [
                workspaceRoleLabels[row.role] ?? row.role,
                row.department || "No department",
                `${row.capacity} hours/week`,
                row.title,
              ] : []),
          ].filter(Boolean).join(" · "),
        issue: false,
      })),
    ];
    return (
      <Page scroll={false}>
        <FlatList
          data={rows}
          keyExtractor={(row) => row.key}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={copy.stack}
          ListHeaderComponent={
            <Box style={copy.stack}>
              {heading}
              <SectionHeading title="Import preview" />
              <StatusNotice tone={preview.issues.length ? "error" : "neutral"}>
                {preview.issues.length
                  ? "Correct the listed rows and choose the updated files."
                  : changes > 0
                    ? `Departments to create: ${departments}. Employee IDs to assign: ${assignments}. Invitations to queue: ${invitations}.`
                    : "These files have no changes to apply."}
              </StatusNotice>
              {replacements > 0 && <StatusNotice tone="error">
                Confirming replaces {replacements} existing invitation(s) and sends new links. The previous links will stop working.
              </StatusNotice>}
            </Box>
          }
          renderItem={({ item }) =>
            item.issue ? (
              <StatusNotice tone="error">
                {item.title}. {item.detail}
              </StatusNotice>
            ) : (
              <Surface>
                <Text style={ui.name}>{item.title}</Text>
                <Text style={ui.subtitle}>{item.detail}</Text>
              </Surface>
            )
          }
        />
        <Box style={copy.stack}>
          {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
          <Action
            title={files.workbook ? "Change workbook" : "Change CSV files"}
            disabled={locked}
            onPress={() => {
              setError("");
              setPreview(undefined);
            }}
          />
          {!!preview.previewKey && !preview.issues.length && changes > 0 && (
            <Action
              title={replacements ? "Confirm import and resend" : "Confirm import"}
              primary
              disabled={locked}
              onPress={apply}
            />
          )}
        </Box>
      </Page>
    );
  }

  return (
    <Page>
      {heading}
      <Text style={ui.subtitle}>
        Choose a staff Excel workbook to reconcile employee IDs, or UTF-8 CSV
        files for departments and invitations. Use up to 200 rows and 256 KiB.
      </Text>
      {!files.departments && !files.employees && <Surface>
        <SectionHeading title="Staff workbook (.xlsx)" description={files.workbook?.name ??
          "Use ID, Name, Email, Department and Designation. Review ID changes and emails before confirming."} />
        <Action title={files.workbook ? "Replace staff workbook" : "Choose staff workbook"}
          disabled={locked} onPress={() => choose("workbook")} />
      </Surface>}
      {!files.workbook && <CsvFiles files={files} locked={locked} onChoose={choose}
        onShare={(kind) => void run((owned) =>
          shareDocument(`${kind}.csv`, peopleImportTemplates[kind], owned, {
            mimeType: "text/csv",
            UTI: "public.comma-separated-values-text",
            dialogTitle: `Share ${kind} template`,
          }),
        )} />}
      {!!Object.keys(files).length && <Action title="Clear selected files" disabled={locked} onPress={() => {
        setFiles({});
        setError("");
        setNotice("");
      }} />}
      {!!notice && <StatusNotice>{notice}</StatusNotice>}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      <Action
        title={busy ? "Working…" : "Preview import"}
        primary
        disabled={locked || (!files.departments && !files.employees && !files.workbook)}
        onPress={inspect}
      />
    </Page>
  );
}

function CsvFiles({ files, locked, onChoose, onShare }: {
  files: PickedFiles;
  locked: boolean;
  onChoose: (kind: PeopleImportFile) => void;
  onShare: (kind: PeopleImportFile) => void;
}) {
  return (["departments", "employees"] as const).map((kind) => (
    <Surface key={kind}>
      <SectionHeading title={`${fileTitles[kind]} CSV`}
        description={files[kind]?.name ?? "Choose a CSV file or share a blank template."} />
      <Action title={`${files[kind] ? "Replace" : "Choose"} ${kind} CSV`}
        disabled={locked} onPress={() => onChoose(kind)} />
      <Action title={`Share ${kind} template`} disabled={locked} onPress={() => onShare(kind)} />
    </Surface>
  ));
}
