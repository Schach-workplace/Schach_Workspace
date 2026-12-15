import { useRef, useState } from "react";
import { router } from "expo-router";
import { Action, Sheet } from "./ConnectUI";
import { Text, Box } from "./GluestackUI";
import { RecordCard, SectionHeading, StatusNotice, Surface, mobileUI } from "./MobileUI";
import { PeopleField } from "./PeopleControls";
import PersonPicker from "./PersonPicker";
import { useWorkspace, type WorkDepartment } from "./Workspace";
import { canAdmin } from "./taskCollaboration";
import { client } from "./client";
import { useExecutionGuard } from "./execution";
import { copy } from "./copy";

export default function PeopleOrganization({ mode, onClose }: {
  mode: "departments" | "reporting";
  onClose: () => void;
}) {
  const w = useWorkspace();
  const [editing, setEditing] = useState<WorkDepartment | "new" | null>(null);
  if (!w.foreground || !w.work) return null;
  const { departments, people } = w.work;
  const admin = canAdmin(w.work);
  const active = people.filter(({ active }) => active);
  const names = new Map(active.map(({ id, name }) => [id, name]));
  const reports = new Map<string, typeof active>();
  for (const person of active) {
    const manager = names.has(person.managerId) ? person.managerId : "";
    const group = reports.get(manager) ?? [];
    group.push(person);
    reports.set(manager, group);
  }
  return (
    <Sheet keyboard title={mode === "departments" ? "Departments" : "Reporting lines"} onClose={onClose}>
      {mode === "departments" && (
        <>
          {admin && !editing && <Action title="Add department" primary onPress={() => setEditing("new")} />}
          {admin && editing ? (
            <DepartmentEditor key={editing === "new" ? editing : editing.id}
              department={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />
          ) : (
            departments.map((department) => (
              <Surface key={department.id}>
                <SectionHeading title={department.name} description={department.description} />
                <Text style={mobileUI.secondary}>
                  {names.get(department.headId ?? "") ?? "No visible department head"}
                </Text>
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
          {[...reports.entries()].map(([manager, members]) => (
            <Surface key={manager}>
              <SectionHeading title={manager ? `Reports to ${names.get(manager)}` : "No visible reporting manager"} />
              {members.map((person) => (
                <RecordCard key={person.id} title={person.name}
                  label={`Open ${person.name}`}
                  detail={person.capacityHours == null ? "" : `${person.capacityHours} hours per week`}
                  onPress={() => {
                    onClose();
                    router.push({ pathname: "/people/[id]", params: { id: person.id, company: w.company } });
                  }} />
              ))}
            </Surface>
          ))}
        </>
      )}
    </Sheet>
  );
}

function DepartmentEditor({ department, onDone }: {
  department?: WorkDepartment;
  onDone: () => void;
}) {
  const w = useWorkspace();
  const guard = useExecutionGuard(department?.id ?? "new-department");
  const [name, setName] = useState(department?.name ?? "");
  const [description, setDescription] = useState(department?.description ?? "");
  const [color, setColor] = useState(department?.color ?? "#F97316");
  const [headId, setHead] = useState(department?.headId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const inFlight = useRef(false);
  const valid = !!name.trim() && name.trim().length <= 120 && description.length <= 4000 &&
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
          ...(department ? { expectedVersion: department.version } : {}),
        });
      if (!current()) return;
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
      <PersonPicker label="Department head" people={(w.work?.people ?? []).filter(({ active }) => active)}
        value={headId} disabled={busy} onChange={setHead} allowNone />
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
