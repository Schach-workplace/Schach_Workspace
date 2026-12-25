import { workspaceRoleLabels } from "../../shared/workspaceNavigation";
import type { Invitation } from "./invitationRules";
import type { WorkData, WorkDepartment } from "./features/shell/workspaceTypes";

export function invitationName(invitation: Invitation) {
  return [invitation.employeeName || invitation.email, invitation.employeeId,
    invitation.status === "expired" ? "Invitation expired" : "Invited"].filter(Boolean).join(" · ");
}

export function plannedHead(department: WorkDepartment, invitations: Invitation[]) {
  return invitations.find((i) => i.departmentId === department.id &&
    i.id === department.plannedHeadInvitationId && !!i.employeeId &&
    i.employeeId === department.plannedHeadEmployeeId);
}

export function peopleDirectory(work: WorkData, visible: Invitation[]) {
  const people = new Map(work.people.map((p) => [p.id, p]));
  const departments = new Map(work.departments.map((d) => [d.id, d]));
  const members = new Set(work.people.map((p) => p.email?.toLowerCase()));
  const invitations = visible.filter((i) =>
    (i.status === "pending" || i.status === "expired") && !members.has(i.email.toLowerCase()));
  const plans = new Map(work.departments.map((d) => [d.id, plannedHead(d, invitations)]));
  const rows = [...work.people, ...invitations].map((p) => {
    const invited = !("active" in p);
    const name = invited ? p.employeeName || p.email : p.name;
    const status = invited ? (p.status === "expired" ? "Expired" : "Invited") :
      p.active ? "Active" : "Inactive";
    const department = departments.get(p.departmentId ?? "");
    const departmentName = department?.name ?? (p.departmentId || p.departmentId == null ?
      "Department unavailable" : "No department");
    const manager = !invited && p.managerId ? people.get(p.managerId) : undefined;
    // The name alone, for the page of the person. Empty when there is nobody, or nobody this reader may see
    let managerName = manager?.name ?? "";
    let managerKey = manager ? "member:" + manager.id : "";
    let reportsTo = manager ? [manager.name, manager.employeeId || manager.email].filter(Boolean).join(" · ") :
      (!invited && (p.managerId || p.managerId == null)
      ? "Manager unavailable" : "No manager assigned");
    const plan = department?.plannedHeadEmployeeId;
    const planned = plans.get(p.departmentId ?? "");
    if (plan && plan !== p.employeeId && (invited || p.active) &&
      !["founder", "ceo", "admin"].includes(p.role)) {
      const head = people.get(department?.headId ?? "");
      if (planned) {
        managerKey = "invite:" + planned.id;
        reportsTo = invitationName(planned);
        managerName = `${planned.employeeName || planned.email} (${planned.status === "expired" ? "invitation expired" : "invited"})`;
      }
      else if (invited && !department?.plannedHeadInvitationId && head?.active &&
        head.employeeId === plan && head.departmentId === p.departmentId) {
        managerKey = "member:" + head.id;
        reportsTo = [head.name, head.employeeId].join(" · ");
        managerName = head.name;
      }
      else if (invited && department?.plannedHeadInvitationId) reportsTo = "Manager unavailable";
    }
    const detail = [
      p.title, workspaceRoleLabels[p.role] ?? p.role,
      p.employeeId ? "Employee ID " + p.employeeId : "No employee ID",
      p.email && p.email !== name ? p.email : "", departmentName,
      reportsTo === "Manager unavailable" || reportsTo === "No manager assigned"
        ? reportsTo : "Reports to " + reportsTo,
      p.capacityHours == null ? "Weekly hours unavailable" : `${p.capacityHours} hours per week`,
    ].filter(Boolean).join(" · ");
    return {
      name, status, detail, reportsTo, managerKey: managerKey || reportsTo, invited, id: p.id, departmentId: p.departmentId,
      key: (invited ? "invite:" : "member:") + p.id,
      title: p.title || workspaceRoleLabels[p.role] || p.role,
      email: p.email, employeeId: p.employeeId, managerName, department: department?.name ?? "",
      search: [name, p.email, p.employeeId, p.title, workspaceRoleLabels[p.role] ?? p.role]
        .filter(Boolean).join(" ").toLowerCase(),
    };
  });
  return { rows, invitations };
}
