// The logic is in features/people/departments/useDepartments.ts, for this view and for the new page.
import { useState, type ReactNode } from "react";
import { router } from "expo-router";
import { Action, Sheet } from "./ConnectUI";
import { Text, Box } from "./GluestackUI";
import { RecordCard, SectionHeading, StatusNotice, Surface, mobileUI } from "./MobileUI";
import { PeopleChoice, PeopleField } from "./PeopleControls";
import { peopleDirectory } from "./peopleDirectory";
import type { Invitation } from "./Invitations";
import { useWorkspace, type WorkDepartment } from "./Workspace";
import { canAdmin } from "./taskCollaboration";
import { copy } from "./copy";
import { planLabel, reportingLines, useDepartmentForm } from "./features/people/departments/useDepartments";

export default function PeopleOrganization({ mode, onClose, directory, invitationStatus }: {
  mode: "departments" | "reporting";
  onClose: () => void;
  directory?: ReturnType<typeof peopleDirectory>;
  invitationStatus?: ReactNode;
}) {
  const w = useWorkspace();
  const [editing, setEditing] = useState<WorkDepartment | "new" | null>(null);
  if (!w.foreground || !w.work) return null;
  const { departments, people } = w.work;
  const admin = canAdmin(w.work);
  const names = new Map(people.filter((p) => p.active).map(({ id, name }) => [id, name]));
  const { rows, invitations } = directory ?? peopleDirectory(w.work, []);
  const reports = reportingLines(rows);
  function row(person: typeof rows[number]) {
    return person.invited ? (
      <Box key={person.key}>
        <Text style={mobileUI.sectionTitle}>{person.name} · {person.status}</Text>
        <Text style={mobileUI.secondary}>{person.detail}</Text>
      </Box>
    ) : (
      <RecordCard key={person.key} title={person.name}
        label={`Open ${person.name} · ${person.detail}`} status={person.status}
        detail={person.detail} onPress={() => {
          onClose();
          router.push({ pathname: "/people/[id]", params: { id: person.id, company: w.company } });
        }} />
    );
  }
  return (
    <Sheet keyboard title={mode === "departments" ? "Departments" : "Reporting lines"} onClose={onClose}>
      {invitationStatus}
      {mode === "departments" && (
        <>
          {admin && !editing && <Action title="Add department" primary onPress={() => setEditing("new")} />}
          {admin && editing ? (
            <DepartmentEditor key={editing === "new" ? editing : editing.id}
              invitations={invitations} incomplete={!!invitationStatus}
              department={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />
          ) : (
            departments.map((department) => (
              <Surface key={department.id}>
                <SectionHeading title={department.name} description={department.description} />
                <Text style={mobileUI.secondary}>
                  {department.headId ? `Head · ${names.get(department.headId) ?? "Unavailable"}` : "No current department head"}
                </Text>
                {admin && !!department.plannedHeadEmployeeId &&
                  <Text style={mobileUI.secondary}>Planned head · {planLabel(department, invitations, people)}</Text>}
                {rows.filter((person) => person.departmentId === department.id).map(row)}
                {admin && !!department.version && (
                  <Action title="Edit department" accessibilityLabel={`Edit ${department.name}`}
                    onPress={() => setEditing(department)} />
                )}
              </Surface>
            ))
          )}
          {!departments.length && !editing && <Text style={mobileUI.secondary}>No departments to show.</Text>}
        </>
      )}
      {mode === "reporting" && (
        <>
          {!reports.length && <Text style={mobileUI.secondary}>No reporting lines to show.</Text>}
          {reports.map(({ key, people: members }) => (
            <Surface key={key}>
              <SectionHeading title={key === "No manager assigned" || key === "Manager unavailable" ?
                key : `Reports to ${members[0].reportsTo}`} />
              {members.map(row)}
            </Surface>
          ))}
        </>
      )}
    </Sheet>
  );
}

function DepartmentEditor({ department, onDone, invitations, incomplete }: {
  department?: WorkDepartment;
  onDone: () => void;
  invitations: Invitation[];
  incomplete: boolean;
}) {
  const form = useDepartmentForm({ department, invitations, incomplete, onDone });
  const { name, setName, description, setDescription, color, setColor, headId, setHead, people, busy, valid,
    needsDecision, stalePlan, needsRefresh, problem } = form;
  const error = problem && (problem.kind === "refused" ? problem.text :
    "Refresh the department list and check the saved values before trying again.");
  return (
    <Box style={copy.stack}>
      <SectionHeading title={department ? "Edit department" : "New department"} />
      <PeopleField label="Department name" disabled={busy} value={name} onChange={setName} />
      <PeopleField label="Description" disabled={busy} value={description} onChange={setDescription} multiline />
      <PeopleField label="Colour (hex)" disabled={busy} value={color} onChange={setColor} />
      <PeopleChoice label="Department head" options={[{ id: "", name: "Not assigned" },
        ...people.map((p) => ({ id: p.id, name: [p.name, p.employeeId || p.email].filter(Boolean).join(" · ") }))]}
        value={headId} disabled={busy || (!!department && incomplete)} onChange={setHead} />
      {department && <>
        {form.hasPlan &&
          <Text style={mobileUI.secondary}>Current reporting plan · {planLabel(department, invitations, people)}</Text>}
        {needsDecision && <StatusNotice>Changing the head affects the reporting plan. Select a planned head or explicitly choose no planned assignment.</StatusNotice>}
        {stalePlan && <StatusNotice tone="error">The selected assignment is no longer available. Review the plan again.</StatusNotice>}
        {/* While somebody must choose, "keep" is no choice and the field shows that nothing is chosen */}
        <PeopleChoice label="Planned reporting head" value={form.plan} disabled={busy || incomplete}
          options={form.planChoices} onChange={form.setPlan} />
      </>}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      <Action title="Save department" primary busy={busy} disabled={!valid || needsRefresh}
        onPress={() => void form.save()} />
      {needsRefresh ? <Action title="Refresh departments" disabled={busy} onPress={() => void form.refresh()} /> :
        <Action title="Cancel" disabled={busy} onPress={onDone} />}
    </Box>
  );
}
