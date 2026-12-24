import { FlatList } from "react-native";
import { Text, Box } from "./GluestackUI";
import { peopleImportEmployeeActions, type PeopleImportFile } from "../../shared/people/bulkImport";
import { workspaceRoleLabels } from "../../shared/workspaceNavigation";
import { Action, ui } from "./ConnectUI";
import { copy } from "./copy";
import { useActionNotice } from "./feedback";
import {
  ScreenHeading,
  SectionHeading,
  StatusNotice,
  Surface,
} from "./MobileUI";
import Page from "./PeoplePage";
import { importNumbers, useBulkImport, type BulkFile, type PickedFiles } from "./features/people/bulk/useBulkImport";

const fileTitles = { departments: "Departments", employees: "Employees" };

export default function PeopleBulkImport() {
  const [notice, setNotice] = useActionNotice();
  const form = useBulkImport();
  const { ready, allowed, files, preview, result, busy, locked, unknown } = form;
  const error = form.error instanceof Error ? form.error.message : form.error ? "CSV action failed." : "";

  function choose(kind: BulkFile) {
    setNotice("");
    void form.choose(kind, () =>
      setNotice(kind === "workbook" ? "Staff workbook selected." : `${fileTitles[kind]} CSV selected.`),
    );
  }
  function inspect() {
    setNotice("");
    void form.inspect();
  }
  const apply = () => void form.apply();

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
    const { departments, replacements, invitations, assignments, changes } = importNumbers(preview);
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
            onPress={form.change}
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
        onShare={(kind) => void form.share(kind)} />}
      {form.typed && <Action title="Clear selected files" disabled={locked} onPress={() => {
        form.clear();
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
