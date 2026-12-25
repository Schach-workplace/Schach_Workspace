// The page stays open after a change that the lists explain, and only then. Found on the emulator (26 December 2026):
// a founder made a department, and the app closed the page as if the own rights had changed.
import { expect, it } from "vitest";
import { keepsRights, rightsOf } from "./readScopes";

type Data = Parameters<typeof rightsOf>[0];
const company = (epoch: number, more: Partial<Data> = {}, role = "founder") => {
  const me = { id: "me", role, departmentId: "", memberAccessEpoch: 1, companyPermissionEpoch: epoch };
  return rightsOf({
    me,
    company: { timezone: "Asia/Kolkata" },
    people: [me, { id: "neha", role: "head", departmentId: "sales" }],
    departments: [{ id: "sales", headId: "neha" }, { id: "store", headId: "" }],
    projects: [{ id: "tower", memberIds: ["me", "neha"] }, { id: "mall", memberIds: null }],
    ...more,
  });
};
const before = company(5);
const sales = { id: "sales", headId: "neha" };
const store = { id: "store", headId: "" };
const tower = { id: "tower", memberIds: ["me", "neha"] };

it.each<[string, Partial<Data>]>([
  ["a new department with a head", { departments: [sales, store, { id: "new", headId: "neha" }] }],
  ["another head", { departments: [sales, { ...store, headId: "neha" }] }],
  ["no head any more", { departments: [{ ...sales, headId: "" }, store] }],
  ["another team of a project", { projects: [{ ...tower, memberIds: ["me"] }] }],
  ["a new project with a team", { projects: [tower, { id: "new", memberIds: ["neha"] }] }],
])("keeps the page of a founder after %s", (_name, more) => {
  expect(keepsRights(before, company(6, more))).toBe(true);
  // More than one step: something else changed too
  expect(keepsRights(before, company(7, more))).toBe(false);
  // Somebody who does not see everything can have lost something
  expect(keepsRights(company(5, {}, "manager"), company(6, more, "manager"))).toBe(false);
});

it.each<[string, Partial<Data>]>([
  ["nothing that the lists show", {}],
  ["a new department without a head", { departments: [sales, store, { id: "new", headId: "" }] }],
  ["a new project without a team", { projects: [tower, { id: "new" }] }],
  ["the same team in another order", { projects: [{ ...tower, memberIds: ["neha", "me"] }] }],
  ["a department that is gone", { departments: [store] }],
])("closes the page when the step is not explained: %s", (_name, more) => {
  expect(keepsRights(before, company(6, more))).toBe(false);
});
