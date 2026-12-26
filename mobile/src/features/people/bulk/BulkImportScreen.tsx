// No drawing: follows NewExpense, the check follows CheckExpense
// M11-T15 (G-PEOPLE-07): add many people from a file. The rules are in useBulkImport.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  peopleImportEmployeeActions,
  type PeopleImportFile,
  type PeopleImportPreview,
} from "../../../../../shared/people/bulkImport";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { FactGrid } from "../../../ui/FactGrid";
import { FieldFrame } from "../../../ui/Field";
import { FileRow } from "../../../ui/FileRow";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { LoadMore, useRowsInSteps } from "../../../ui/loadMore";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SectionTitle } from "../../../ui/SectionTitle";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { roleName } from "../add/AccessFields";
import { LeaderPage } from "../add/LeaderPage";
import { importErrorText, importNumbers, useBulkImport, type BulkFile } from "./useBulkImport";

const PAGE = { page: "/people/import", title: "Add many people", offlineTitle: "Adding people needs internet" };
const FILES: Record<BulkFile, { label: string; needs: string }> = {
  workbook: {
    label: "Excel file",
    needs: "One sheet with the columns ID, Name, Email, Department and Designation.",
  },
  departments: { label: "Departments", needs: "Columns: department_name, description, color." },
  employees: { label: "People", needs: "Columns: email, department_name, role, title, weekly_capacity." },
};
/** Simple words for what happens with one person. */
const WHAT: Record<keyof typeof peopleImportEmployeeActions, string> = {
  invite: "Gets an invitation",
  replace_invite: "Gets a new invitation, the old link stops",
  member: "Is in the company already",
  rejoin: "Was here before. Bring the person back in People",
  pending: "Is invited already",
  expired: "The invitation has ended. Send it again in People",
  assign_id: "Gets the employee ID",
  assign_invitation_id: "The invitation gets the employee ID",
};
const counted = (count: number, one: string, more: string) => `${count} ${count === 1 ? one : more}`;

export function BulkImportScreen() {
  // New departments change the access of the company, and that starts this page again. The address keeps the result
  const { departments, invitations, ids } = useLocalSearchParams<{
    departments?: string;
    invitations?: string;
    ids?: string;
  }>();
  return (
    <LeaderPage {...PAGE}>
      {(work) =>
        invitations !== undefined ? (
          <ImportDone departments={departments ?? "0"} invitations={invitations} ids={ids ?? "0"} />
        ) : work.peopleBulkImportEnabled ? (
          <ImportForm />
        ) : (
          <PageFrame {...PAGE}>
            <ScreenState
              icon={icons.sheetFile}
              title="This is not switched on"
              detail="Your server does not allow a file with many people. Add them one by one."
            />
          </PageFrame>
        )
      }
    </LeaderPage>
  );
}

function ImportDone(numbers: { departments: string; invitations: string; ids: string }) {
  const { company } = useWorkspace();
  return (
    <PageFrame
      {...PAGE}
      testID="import-done"
      strip={
        <ActionStrip note="Everything is saved" noteIcon={icons.check}>
          <Button
            kind="primary"
            label="Back to People"
            onPress={() => router.dismissTo({ pathname: "/people", params: { company } })}
          />
        </ActionStrip>
      }
    >
      <View style={styles.form}>
        <Notice
          kind="green"
          text={
            numbers.invitations === "0"
              ? "The import is done."
              : "The import is done. The invitations go out by email now."
          }
        />
        <FactGrid
          facts={[
            { icon: icons.place, label: "New departments", value: numbers.departments },
            { icon: icons.email, label: "Invitations", value: numbers.invitations },
            { icon: icons.tag, label: "Employee IDs", value: numbers.ids },
          ]}
        />
      </View>
    </PageFrame>
  );
}

function ImportForm() {
  const { strip } = useConnection();
  const say = useMessage();
  const form = useBulkImport();
  const { files, preview, locked, unknown, error } = form;
  const [way, setWay] = useState<"excel" | "csv">("excel");
  const [throwing, setThrowing] = useState(false);
  const { freePage, question } = useLeaveQuestion(form.typed && !unknown, form.discard);

  function mayStart() {
    if (phoneOffline(strip)) say({ kind: "failed", title: "No internet", detail: "Your files stay here." });
    else if (!form.ready) say({ kind: "info", title: "We are checking your access", detail: "Try again in a moment." });
    else return true;
    return false;
  }
  function start() {
    if (!mayStart()) return;
    void form.apply((saved) => {
      freePage();
      router.setParams({
        departments: String(saved.departmentsCreated),
        invitations: String(saved.invitationsQueued),
        ids: String(saved.employeeIdsAssigned ?? 0),
      });
    });
  }

  if (unknown && !locked)
    return (
      <PageFrame
        {...PAGE}
        strip={
          <ActionStrip note="No answer yet" noteIcon={icons.record}>
            <Button label="Discard" icon={icons.close} onPress={() => setThrowing(true)} />
            <Button
              kind="primary"
              label="Check again"
              icon={icons.retry}
              testID="import-check-again"
              onPress={start}
            />
          </ActionStrip>
        }
      >
        <ScreenState
          icon={icons.question}
          title="We do not know if it worked"
          detail="The answer did not come. Check again is safe: nobody is invited twice."
        />
        <ConfirmSheet
          open={throwing}
          title="Discard this?"
          detail="The people may be invited already. Look at the list of people before you start again."
          confirmLabel="Discard"
          confirmIcon={icons.close}
          danger
          onConfirm={() => {
            setThrowing(false);
            form.abandon();
          }}
          onClose={() => setThrowing(false)}
        />
      </PageFrame>
    );

  if (preview) {
    const numbers = importNumbers(preview);
    const problems = preview.issues.length;
    const possible = !problems && !!preview.previewKey && numbers.changes > 0;
    return (
      <PageFrame
        {...PAGE}
        title="Check the file"
        testID="import-check"
        onBack={locked ? undefined : form.change}
        strip={
          <ActionStrip
            note={
              locked
                ? "Importing"
                : problems
                  ? counted(problems, "problem", "problems")
                  : possible
                    ? "Ready to import"
                    : "Nothing to import"
            }
            noteIcon={icons.record}
          >
            {possible ? (
              <>
                {locked ? null : <Button label="Change" icon={icons.edit} onPress={form.change} />}
                <Button
                  kind="primary"
                  label="Import"
                  icon={icons.check}
                  busy={locked}
                  busyLabel="Importing…"
                  testID="import-start"
                  onPress={start}
                />
              </>
            ) : (
              <Button
                kind="primary"
                label="Change the file"
                icon={icons.upload}
                testID="import-change"
                onPress={form.change}
              />
            )}
          </ActionStrip>
        }
      >
        <View style={styles.top}>
          {error ? <Notice kind="red" text={importErrorText(error)} /> : null}
          {problems ? (
            <Notice kind="red" text="Correct these rows in your file, then choose the file again. Nothing was saved." />
          ) : possible ? null : (
            <Notice text="Everything in this file is in your company already." />
          )}
          {numbers.replacements ? (
            <Notice
              kind="red"
              text={`${counted(numbers.replacements, "person has", "people have")} an open invitation. They get a new link, and the old link stops working.`}
            />
          ) : null}
          <FactGrid
            facts={[
              { icon: icons.place, label: "New departments", value: String(numbers.departments) },
              { icon: icons.email, label: "Invitations", value: String(numbers.invitations) },
              { icon: icons.tag, label: "Employee IDs", value: String(numbers.assignments) },
            ]}
          />
        </View>
        <CheckRows preview={preview} />
        {question}
      </PageFrame>
    );
  }

  const kinds: readonly BulkFile[] = way === "excel" ? ["workbook"] : ["departments", "employees"];
  const chosen = kinds.some((kind) => files[kind]);
  return (
    <PageFrame
      {...PAGE}
      testID="import-form"
      strip={
        <ActionStrip
          note={locked ? "One moment" : chosen ? "Nothing is saved yet" : "No file yet"}
          noteIcon={icons.record}
        >
          <Button
            kind="primary"
            label="Check file"
            icon={icons.check}
            busy={locked}
            busyLabel="Working…"
            testID="import-inspect"
            onPress={() => {
              if (!chosen) say({ kind: "missing", title: "No file yet", detail: "Choose a file first." });
              else if (mayStart()) void form.inspect();
            }}
          />
        </ActionStrip>
      }
    >
      <View style={styles.form}>
        <Text style={styles.intro}>
          Everybody in the file gets an invitation by email. A file can have 200 rows and 256 KB. First we only check it.
        </Text>
        <ChoiceSwitch
          label="Kind of file"
          options={[
            { value: "excel", label: "One Excel file" },
            { value: "csv", label: "Two CSV files" },
          ]}
          value={way}
          onChange={(next) => {
            if (locked) return;
            form.clear();
            setWay(next);
          }}
        />
        {error ? <Notice kind="red" text={importErrorText(error)} /> : null}
        {way === "csv" ? <Text style={styles.intro}>One of the two is enough.</Text> : null}
        {kinds.map((kind) => {
          const file = files[kind];
          const { label, needs } = FILES[kind];
          return (
            <FieldFrame key={kind} label={label} help={needs} loose>
              <View style={styles.file}>
                {file ? (
                  <FileRow name={file.name} type={kind === "workbook" ? "XLSX" : "CSV"} size={file.bytes} />
                ) : null}
                <View style={styles.buttons}>
                  <Button
                    label={file ? "Change" : "Choose"}
                    spokenLabel={`${file ? "Change" : "Choose"} the file, ${label}`}
                    icon={icons.upload}
                    testID={`import-choose-${kind}`}
                    onPress={() => void form.choose(kind)}
                  />
                  {kind === "workbook" ? null : (
                    <TextButton
                      label="Share an empty file"
                      spokenLabel={`Share an empty file, ${label}`}
                      icon={icons.share}
                      testID={`import-share-${kind}`}
                      onPress={() => void form.share(kind)}
                    />
                  )}
                </View>
              </View>
            </FieldFrame>
          );
        })}
      </View>
      {question}
    </PageFrame>
  );
}

const SHEET: Record<PeopleImportFile, string> = { departments: "Departments", employees: "People" };

/** Only what is drawn: the numbers above and the import itself use the whole file. */
function CheckRows({ preview }: { preview: PeopleImportPreview }) {
  // One count for the three lists, so that new rows always come at the end of the page
  const steps = useRowsInSteps([...preview.issues, ...preview.departments, ...preview.employees]);
  const issues = preview.issues.slice(0, steps.rows.length);
  const departments = preview.departments.slice(0, steps.rows.length - issues.length);
  const employees = preview.employees.slice(0, steps.rows.length - issues.length - departments.length);
  return (
    <>
      {issues.length ? <SectionTitle title="Problems" /> : null}
      {issues.map(({ file, row, message }, index) => (
        <ListRow
          key={`${file}:${row}:${index}`}
          title={`${SHEET[file]}, row ${row}`}
          second={message}
          first={index === 0}
          testID="import-problem"
        />
      ))}
      {departments.length ? <SectionTitle title="Departments" /> : null}
      {departments.map(({ row, name, existingId }, index) => (
        <ListRow
          key={`${row}:${index}`}
          title={name || `Row ${row}`}
          second={existingId ? "Is there already" : "New department"}
          first={index === 0}
        />
      ))}
      {employees.length ? <SectionTitle title="People" /> : null}
      {employees.map((person, index) => {
        const invited = person.action === "invite" || person.action === "replace_invite";
        const { employeeId, previousEmployeeId } = person;
        return (
          <Card key={`${person.row}:${index}`} style={styles.person}>
            <Text style={styles.name}>{person.name || person.email || `Row ${person.row}`}</Text>
            {person.name && person.email ? <Text style={styles.line}>{person.email}</Text> : null}
            <Text style={styles.line}>{WHAT[person.action]}</Text>
            {employeeId ? (
              <Text style={styles.line}>
                {previousEmployeeId && previousEmployeeId !== employeeId
                  ? `Employee ID ${employeeId}, before ${previousEmployeeId}`
                  : `Employee ID ${employeeId}`}
              </Text>
            ) : null}
            {invited ? (
              <Text style={styles.line}>
                {[
                  roleName(person.role),
                  person.department || "No department",
                  person.title,
                  `${person.capacity} hours a week`,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </Text>
            ) : null}
          </Card>
        );
      })}
      <LoadMore more={steps.more} load={steps.showMore} testID="import-rows-more" />
    </>
  );
}

const styles = StyleSheet.create({
  form: { padding: space.lg, paddingBottom: space.xxl, gap: space.fields },
  top: { padding: space.lg, paddingBottom: 0, gap: space.lg },
  intro: { ...text.longText, color: color.sub },
  file: { gap: space.near },
  buttons: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.lg },
  person: { marginHorizontal: space.lg, marginBottom: space.near },
  name: { ...text.rowTitle, color: color.ink },
  line: { ...text.meta, color: color.sub },
});
