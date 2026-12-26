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
  ["another team and a new project", { projects: [{ ...tower, memberIds: ["me"] }, { id: "new", memberIds: ["neha"] }] }],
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

// Found on the emulator (26 December 2026): a head of department made a project with a team, and the app went to Home
it.each(["founder", "head", "manager", "member"])("keeps the page of a %s after a new project with a team", (role) => {
  const mall = { id: "mall", memberIds: null };
  const projects = [tower, mall, { id: "new", memberIds: ["me", "neha"] }];
  const old = company(5, {}, role);
  expect(keepsRights(old, company(6, { projects }, role))).toBe(true);
  // More than one step: something else changed too
  expect(keepsRights(old, company(7, { projects }, role))).toBe(false);
});
it.each<[string, Partial<Data>]>([
  ["the new project has no team", { projects: [tower, { id: "mall" }, { id: "new" }] }],
  ["another project is gone", { projects: [tower, { id: "new", memberIds: ["neha"] }] }],
  ["another team changed too", { projects: [{ ...tower, memberIds: ["me"] }, { id: "mall" }, { id: "new", memberIds: ["neha"] }] }],
  ["a person is gone", { people: [], projects: [tower, { id: "mall" }, { id: "new", memberIds: ["neha"] }] }],
  ["a department has another head", { departments: [sales, { ...store, headId: "neha" }], projects: [tower, { id: "mall" }, { id: "new", memberIds: ["neha"] }] }],
])("closes the page of a head when %s", (_name, more) => {
  expect(keepsRights(company(5, {}, "head"), company(6, more, "head"))).toBe(false);
});

// Found on the emulator (26 December 2026): an employee saved a guide, and the app went to Home
it.each(["founder", "manager", "member"])("keeps the page of a %s when the one step is the own save", (role) => {
  const old = company(5, {}, role);
  expect(keepsRights(old, company(6, {}, role), true)).toBe(true);
  expect(keepsRights(old, company(7, {}, role), true)).toBe(false);
  expect(keepsRights(old, company(6, { people: [] }, role), true)).toBe(false);
});
