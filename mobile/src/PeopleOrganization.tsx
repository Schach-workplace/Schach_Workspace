import { useRef, useState, type ReactNode } from "react";
import { router } from "expo-router";
import { Action, Sheet } from "./ConnectUI";
import { Text, Box } from "./GluestackUI";
import { RecordCard, SectionHeading, StatusNotice, Surface, mobileUI } from "./MobileUI";
import { PeopleChoice, PeopleField } from "./PeopleControls";
import { invitationName, peopleDirectory, plannedHead } from "./peopleDirectory";
import type { Invitation } from "./Invitations";
import { useWorkspace, type WorkDepartment } from "./Workspace";
import { canAdmin } from "./taskCollaboration";
import { client } from "./client";
import { useExecutionGuard } from "./execution";
import { copy } from "./copy";
import { useUnsavedForm } from "./features/shell/unsavedForm";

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
  const reports = new Map<string, typeof rows>();
  for (const person of rows) {
    if (person.status === "Inactive") continue;
    const group = reports.get(person.managerKey) ?? [];
    group.push(person);
    reports.set(person.managerKey, group);
  }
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
          {!reports.size && <Text style={mobileUI.secondary}>No reporting lines to show.</Text>}
          {[...reports.entries()].map(([key, members]) => (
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

function planLabel(department: WorkDepartment, invitations: Invitation[], people: { id: string; name: string;
  employeeId?: string; active: boolean; departmentId: string }[]) {
  const candidate = plannedHead(department, invitations);
  if (candidate) return invitationName(candidate);
  const active = !department.plannedHeadInvitationId && people.find((p) => p.active &&
    p.departmentId === department.id && p.id === department.headId && p.employeeId === department.plannedHeadEmployeeId);
  return active ? `${active.name} · ${active.employeeId} · Active` : `${department.plannedHeadEmployeeId} · Unavailable`;
}

function DepartmentEditor({ department, onDone, invitations, incomplete }: {
  department?: WorkDepartment;
  onDone: () => void;
  invitations: Invitation[];
  incomplete: boolean;
}) {
  const w = useWorkspace();
  const guard = useExecutionGuard(department?.id ?? "new-department");
  const [name, setName] = useState(department?.name ?? "");
  const [description, setDescription] = useState(department?.description ?? "");
  const [color, setColor] = useState(department?.color ?? "#F97316");
  const [headId, setHead] = useState(department?.headId ?? "");
  const [plan, setPlan] = useState<string | null>(null);
  const values = JSON.stringify([name, description, color, headId, plan]);
  const [opened] = useState(values);
  const sent = useUnsavedForm(values !== opened);
  const people = (w.work?.people ?? []).filter((p) => p.active);
  const active = people.find((p) => p.id === headId && p.employeeId && p.departmentId === department?.id);
  const candidates = invitations.filter((i) => i.departmentId === department?.id && i.employeeId);
  const headChanged = headId !== (department?.headId ?? "");
  const needsDecision = headChanged && !!department?.plannedHeadEmployeeId && plan === null;
  const choices = [
    { id: "none", name: "No planned assignment" },
    ...(active ? [{ id: "active:" + active.employeeId, name: `${active.name} · ${active.employeeId} · Active` }] : []),
    ...candidates.map((i) => ({ id: `invite:${i.id}:${i.employeeId}`, name: invitationName(i) })),
  ];
  const stalePlan = plan !== null && !choices.some((c) => c.id === plan);
  const planned = candidates.find((i) => `invite:${i.id}:${i.employeeId}` === plan);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const inFlight = useRef(false);
  const valid = !needsDecision && !stalePlan && (!incomplete || (!headChanged && plan === null)) &&
    !!name.trim() && name.trim().length <= 120 && description.length <= 4000 &&
    /^#[0-9a-f]{6}$/i.test(color) && (!department || !!department.version);
  async function save() {
    if (inFlight.current || !valid || needsRefresh || !w.work || !canAdmin(w.work)) return;
    const current = guard();
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const path = `/companies/${encodeURIComponent(w.company)}/departments`;
      await client.request(department ? `${path}/${encodeURIComponent(department.id)}` : path,
        department ? "PATCH" : "POST", {
          name: name.trim(), description, color, headId,
          ...(department && (plan !== null || department.plannedHeadEmployeeId) ? {
            plannedHeadEmployeeId: plan === null ? department.plannedHeadEmployeeId :
              planned?.employeeId ?? (plan.startsWith("active:") ? active?.employeeId : ""),
            plannedHeadInvitationId: plan === null ? department.plannedHeadInvitationId ?? "" : planned?.id ?? "",
          } : {}),
          ...(department ? { expectedVersion: department.version } : {}),
        });
      if (!current()) return;
      sent();
      setNeedsRefresh(true);
      await w.refresh();
      if (current()) onDone();
    } catch (e) {
      if (!current()) return;
      const status = (e as { status?: number }).status;
      if (status === 409 || !status) {
        setNeedsRefresh(true);
        setError("Refresh the department list and check the saved values before trying again.");
      } else setError((e as Error).message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <Box style={copy.stack}>
      <SectionHeading title={department ? "Edit department" : "New department"} />
      <PeopleField label="Department name" disabled={busy} value={name} onChange={setName} />
      <PeopleField label="Description" disabled={busy} value={description} onChange={setDescription} multiline />
      <PeopleField label="Colour (hex)" disabled={busy} value={color} onChange={setColor} />
      <PeopleChoice label="Department head" options={[{ id: "", name: "Not assigned" },
        ...people.map((p) => ({ id: p.id, name: [p.name, p.employeeId || p.email].filter(Boolean).join(" · ") }))]}
        value={headId} disabled={busy || (!!department && incomplete)} onChange={(id) => {
          if (id !== headId) { setHead(id); setPlan(null); }
        }} />
      {department && <>
        {!!department.plannedHeadEmployeeId &&
          <Text style={mobileUI.secondary}>Current reporting plan · {planLabel(department, invitations, people)}</Text>}
        {needsDecision && <StatusNotice>Changing the head affects the reporting plan. Select a planned head or explicitly choose no planned assignment.</StatusNotice>}
        {stalePlan && <StatusNotice tone="error">The selected assignment is no longer available. Review the plan again.</StatusNotice>}
        <PeopleChoice label="Planned reporting head" value={plan ?? (department.plannedHeadEmployeeId ? "keep" : "none")}
          disabled={busy || incomplete} options={plan === null && !!department.plannedHeadEmployeeId && !needsDecision ?
            [{ id: "keep", name: "Keep current reporting plan" }, ...choices] : choices}
          onChange={(id) => setPlan(id === "keep" ? null : id)} />
      </>}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      <Action title="Save department" primary busy={busy} disabled={!valid || needsRefresh}
        onPress={() => void save()} />
      {needsRefresh ? (
        <Action title="Refresh departments" disabled={busy} onPress={() => void w.refresh().then(onDone)
          .catch((e: Error) => setError(e.message))} />
      ) : <Action title="Cancel" disabled={busy} onPress={onDone} />}
    </Box>
  );
}
