// M11-T10.1: the departments, who reports to whom, and saving a department. The planned head is never lost: it goes with
// every change, and when the head changes, somebody must say what happens with the plan.
import { useMemo, useRef, useState } from "react";
import { client } from "../../../client";
import { useExecutionGuard, useExecutionRead } from "../../../execution";
import { isLeader, type Invitation } from "../../../invitationRules";
import { invitationName, peopleDirectory, plannedHead } from "../../../peopleDirectory";
import { canAdmin } from "../../../taskCollaboration";
import { useWorkspace, type WorkDepartment } from "../../../Workspace";
import { useUnsavedForm } from "../../shell/unsavedForm";

export type DirectoryRow = ReturnType<typeof peopleDirectory>["rows"][number];

export const NAME_MOST = 120;
export const DESCRIPTION_MOST = 4000;
const FIRST_COLOR = "#F97316"; // check-ui-ok: a value of the data, the server gives it to a department without a colour

/** Active and invited people, by the person they report to. */
export function reportingLines(rows: readonly DirectoryRow[]) {
  const groups = new Map<string, DirectoryRow[]>();
  for (const person of rows) {
    if (person.status === "Inactive") continue;
    const group = groups.get(person.managerKey);
    if (group) group.push(person);
    else groups.set(person.managerKey, [person]);
  }
  return [...groups].map(([key, people]) => ({ key, people }));
}

type PlanPerson = { id: string; name: string; employeeId?: string; active: boolean; departmentId: string };

export function planLabel(
  department: WorkDepartment,
  invitations: Invitation[],
  people: readonly PlanPerson[],
): string {
  const candidate = plannedHead(department, invitations);
  if (candidate) return invitationName(candidate);
  const active =
    !department.plannedHeadInvitationId &&
    people.find(
      (p) =>
        p.active &&
        p.departmentId === department.id &&
        p.id === department.headId &&
        p.employeeId === department.plannedHeadEmployeeId,
    );
  return active
    ? `${active.name} · ${active.employeeId} · Active`
    : `${department.plannedHeadEmployeeId} · Unavailable`;
}

export function useDepartments() {
  const w = useWorkspace();
  const work = w.foreground ? w.work : null;
  const leader = isLeader(work?.me.role);
  const read = useExecutionRead<{ invitations?: Invitation[] | null }>("/invitations?status=pending", leader);
  const invited = leader ? read.data?.invitations : null;
  const { rows, invitations } = useMemo(
    () => (work ? peopleDirectory(work, invited ?? []) : { rows: [], invitations: [] }),
    [work, invited],
  );
  return {
    /** null: nothing to show yet. */
    work,
    leader,
    /** The other roles get only people linked to their work, so a number would be wrong for them. */
    everybody: leader || work?.me.role === "viewer",
    departments: work?.departments ?? [],
    rows,
    invitations,
    /** The invited people. A head can only be changed when they are complete. */
    invited: {
      state: !leader || read.ready ? "ready" : read.error ? "failed" : "loading",
      retry: read.retry,
    } as const,
  };
}
export type DepartmentList = ReturnType<typeof useDepartments>;

export type DepartmentFormOptions = {
  department?: WorkDepartment; // nothing: a new one
  invitations: Invitation[];
  incomplete: boolean; // the invited people are not (all) here
  onDone: (saved: boolean) => void; // the lists are read again. Not saved: somebody only loaded them again
};

/** Why it did not go well. After the first three the lists must be read again before anything is sent. */
export type DepartmentProblem = { kind: "changed" | "unknown" | "savedNotRead" | "refused"; text: string };

export function useDepartmentForm({ department, invitations, incomplete, onDone }: DepartmentFormOptions) {
  const w = useWorkspace();
  const guard = useExecutionGuard(department?.id ?? "new-department");
  const [name, setName] = useState(department?.name ?? "");
  const [description, setDescription] = useState(department?.description ?? "");
  const [color, setColor] = useState(department?.color ?? FIRST_COLOR);
  const [headId, setHeadId] = useState(department?.headId ?? "");
  const [plan, setPlan] = useState<string | null>(null); // null: nobody touched it
  const values = JSON.stringify([name, description, color, headId, plan]);
  const [opened] = useState(values);
  const typed = values !== opened;
  const sent = useUnsavedForm(typed);

  const people = (w.work?.people ?? []).filter((p) => p.active);
  const active = people.find((p) => p.id === headId && p.employeeId && p.departmentId === department?.id);
  const candidates = invitations.filter((i) => i.departmentId === department?.id && i.employeeId);
  const headChanged = headId !== (department?.headId ?? "");
  const hasPlan = !!department?.plannedHeadEmployeeId;
  const needsDecision = headChanged && hasPlan && plan === null;
  const choices = [
    { id: "none", name: "No planned assignment" },
    ...(active
      ? [{ id: "active:" + active.employeeId, name: `${active.name} · ${active.employeeId} · Active` }]
      : []),
    ...candidates.map((i) => ({ id: `invite:${i.id}:${i.employeeId}`, name: invitationName(i) })),
  ];
  const stalePlan = plan !== null && !choices.some((c) => c.id === plan);
  const planned = candidates.find((i) => `invite:${i.id}:${i.employeeId}` === plan);

  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<DepartmentProblem | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const wasSaved = useRef(false);
  const inFlight = useRef(false);

  const errors = {
    name: !name.trim()
      ? "Give the department a name."
      : name.trim().length > NAME_MOST
        ? `Make the name shorter. ${NAME_MOST} letters are the most.`
        : undefined,
    description:
      description.length > DESCRIPTION_MOST ? `Make it shorter. ${DESCRIPTION_MOST} letters are the most.` : undefined,
    color: /^#[0-9a-f]{6}$/i.test(color)
      ? undefined
      : "Write # and six numbers or letters from A to F.",
    plan: needsDecision
      ? "The head changed. Choose who is the head from later on."
      : stalePlan
        ? "This person cannot be chosen any more. Choose again."
        : undefined,
  };
  const valid =
    !Object.values(errors).some(Boolean) &&
    (!incomplete || (!headChanged && plan === null)) &&
    (!department || !!department.version);

  async function save() {
    if (inFlight.current || !valid || needsRefresh || !w.work || !canAdmin(w.work)) return;
    const current = guard();
    inFlight.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const path = `/companies/${encodeURIComponent(w.company)}/departments`;
      await client.request(
        department ? `${path}/${encodeURIComponent(department.id)}` : path,
        department ? "PATCH" : "POST",
        {
          name: name.trim(),
          description,
          color,
          headId,
          ...(department && (plan !== null || hasPlan)
            ? {
                plannedHeadEmployeeId:
                  plan === null
                    ? department.plannedHeadEmployeeId
                    : (planned?.employeeId ?? (plan.startsWith("active:") ? active?.employeeId : "")),
                plannedHeadInvitationId:
                  plan === null ? (department.plannedHeadInvitationId ?? "") : (planned?.id ?? ""),
              }
            : {}),
          ...(department ? { expectedVersion: department.version } : {}),
        },
      );
      if (!current()) return;
      wasSaved.current = true;
      sent();
      setNeedsRefresh(true);
      const generation = client.generation;
      await w.refresh();
      // Another head changes the rights in the company, so `current` can be over although all is well
      if (generation === client.generation) onDone(true);
    } catch (e) {
      if (!current()) return;
      const { status, message } = e as { status?: number; message: string };
      const saved = wasSaved.current;
      if (saved || status === 409 || !status) {
        setNeedsRefresh(true);
        setProblem({ kind: saved ? "savedNotRead" : status === 409 ? "changed" : "unknown", text: message });
      } else setProblem({ kind: "refused", text: message });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return {
    name,
    setName,
    description,
    setDescription,
    color,
    setColor,
    headId,
    setHead: (id: string) => {
      if (id === headId) return;
      setHeadId(id);
      setPlan(null);
    },
    /** Active people of the company: one of them can be the head. */
    people,
    hasPlan,
    /** "keep": the plan stays as it is. */
    plan: plan ?? (hasPlan ? "keep" : "none"),
    setPlan: (id: string) => setPlan(id === "keep" ? null : id),
    planChoices:
      plan === null && hasPlan && !needsDecision
        ? [{ id: "keep", name: "Keep current reporting plan" }, ...choices]
        : choices,
    needsDecision,
    stalePlan,
    typed: typed && !needsRefresh,
    errors,
    valid,
    busy,
    problem,
    /** Nothing can be sent before the lists are read again. */
    needsRefresh,
    save,
    refresh: async () => {
      try {
        await w.refresh();
        onDone(wasSaved.current);
      } catch (e) {
        setProblem({ kind: "refused", text: (e as Error).message });
      }
    },
  };
}
