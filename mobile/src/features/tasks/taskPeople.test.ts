// U-TASK-03: the lists offer exactly what canCreate in backend/platform/permissions.go accepts, for all 8 roles.
import { describe, expect, it } from "vitest";
import { taskCollaborators } from "../../../../shared/taskCollaborators";
import type { WorkData } from "../shell/workspaceTypes";
import {
  allowedCollaborators,
  allowedDepartments,
  allowedOwners,
  allowedReviewers,
  asChoices,
  mayCreateTask,
  needsDepartment,
  onlyOwnTasks,
} from "./taskPeople";

const ROLES = ["founder", "ceo", "admin", "head", "manager", "member", "finance", "viewer"] as const;
type Role = (typeof ROLES)[number];

const person = (id: string, role: string, departmentId: string, managerId = "", active = true) => ({
  id, name: id, role, departmentId, managerId, active, title: "",
});
const data = (role: Role) => {
  const me = person("me", role, "d1", "top");
  return {
    me,
    people: [
      me,
      person("top", "founder", ""),
      person("sameRoom", "member", "d1", "top"),
      person("myReport", "member", "d2", "me"),
      person("reportOfReport", "member", "d2", "myReport"),
      person("other", "member", "d2", "top"),
      person("looker", "viewer", "d2", "top"),
      person("gone", "member", "d1", "me", false),
    ],
    departments: [{ id: "d1", name: "Design" }, { id: "d2", name: "Site" }],
    tasks: [],
  } as unknown as WorkData;
};

// Copied from the server, so that a change there must be made here too
function serverCanCreate(work: WorkData, owner: string, department: string): boolean {
  const { role, departmentId, id } = work.me;
  const target = work.people.find((one) => one.id === owner);
  if (!target?.active) return false;
  const below = () => {
    let current: typeof target | undefined = target;
    while (current?.managerId) {
      if (current.managerId === id) return true;
      const above: string = current.managerId;
      current = work.people.find((one) => one.id === above);
    }
    return false;
  };
  if (["founder", "ceo", "admin"].includes(role)) return true;
  if (role === "head")
    return department !== "" && department === departmentId && (owner === id || target.departmentId === departmentId);
  if (role === "manager") return (owner === id || below()) && ["", departmentId].includes(department);
  if (role === "member" || role === "finance") return owner === id && ["", departmentId].includes(department);
  return false;
}

describe.each(ROLES)("%s", (role) => {
  const work = data(role);
  const owners = mayCreateTask(work) ? allowedOwners(work).map(({ id }) => id) : [];
  const departments = [
    ...(needsDepartment(work) ? [] : [""]),
    ...allowedDepartments(work).map(({ id }) => id),
  ];

  it("offers every owner that the server accepts, and nobody else", () => {
    const accepted = work.people
      .filter(({ id }) => ["", "d1", "d2"].some((department) => serverCanCreate(work, id, department)))
      .map(({ id }) => id);
    expect(owners).toEqual(accepted);
  });

  it("offers only departments that the server accepts with each owner", () => {
    for (const owner of owners)
      for (const department of ["", "d1", "d2"])
        expect([owner, department, departments.includes(department)]).toEqual([
          owner, department, serverCanCreate(work, owner, department),
        ]);
  });
});

it("lists all eligible collaborators without widening the ordinary people list", () => {
  const work = data("member");
  const companyPeople = taskCollaborators(work);
  work.people = [work.me];
  work.taskAssignments = {
    departments: work.departments,
    owners: [{ ...work.me, reviewerId: "" }],
    collaborators: [...companyPeople],
  };
  expect(taskCollaborators(work).map((one) => one.id)).toContain("other");
  expect(taskCollaborators(work).map((one) => one.id)).toContain("looker");
  expect(taskCollaborators(work).map((one) => one.id)).not.toContain("gone");
  expect(work.people).toHaveLength(1);
});

it("fixes the owner for somebody without a team", () => {
  for (const role of ROLES.filter((one) => one !== "viewer")) {
    const work = data(role);
    expect([role, onlyOwnTasks(work, allowedOwners(work))]).toEqual([role, role === "member" || role === "finance"]);
  }
});

it("never offers the owner, a viewer or an inactive person as the reviewer", () => {
  const work = data("founder");
  expect(allowedReviewers(work, "me").map(({ id }) => id)).toEqual(["top", "sameRoom", "myReport", "reportOfReport", "other"]);
  expect(allowedReviewers(work, "other").map(({ id }) => id)).not.toContain("other");
  expect(allowedCollaborators(work).map(({ id }) => id)).toContain("looker");
  expect(allowedCollaborators(work).map(({ id }) => id)).not.toContain("gone");
});

it("keeps a person and a department that a project or a template chose", () => {
  const work = data("member");
  expect(allowedOwners(work, "other").map(({ id }) => id)).toEqual(["me", "other"]);
  expect(allowedDepartments(work, "d2").map(({ id }) => id)).toEqual(["d1", "d2"]);
});

it("marks the own name and tells equal names apart", () => {
  const work = data("founder");
  expect(asChoices(work, work.people).slice(0, 3)).toEqual([
    { id: "me", name: "me (you)", detail: "Design" },
    { id: "top", name: "top", detail: undefined },
    { id: "sameRoom", name: "sameRoom", detail: "Design" },
  ]);
});
