// @vitest-environment happy-dom
// U-PEOPLE-01: search, filters, status and the count text of the list of people.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { grantableRoles, isLeader } from "../../invitationRules";
import { usePeopleList, type PeopleList } from "./usePeopleList";

const env = vi.hoisted(() => ({
  w: {} as any,
  read: { data: null, error: "", ready: false, retry: vi.fn() } as any,
  asked: vi.fn(),
}));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));
vi.mock("../../execution", () => ({
  useExecutionRead: (path: string, enabled: boolean) => {
    env.asked(path, enabled);
    return env.read;
  },
}));

const person = (id: string, name: string, more = {}) => ({
  id, name, email: `${id}@schach.demo`, employeeId: "", role: "member", title: "Engineer",
  departmentId: "d1", managerId: "", active: true, capacityHours: 40, ...more,
});
const invitation = (id: string, email: string, more = {}) => ({
  id, email, role: "member", title: "", invitedByName: "Aditi", status: "pending", expiresAt: "", departmentId: "d2", ...more,
});
const workspace = (role: string) => {
  const me = person("me", "Rohan Mehta", { role, title: "Operations Lead" });
  return {
    company: "c",
    foreground: true,
    session: { user: { id: "me" }, companies: [{ id: "c", name: "Schach Engineers" }] },
    work: {
      me,
      company: { id: "c", timezone: "Asia/Kolkata" },
      people: [
        me,
        person("aditi", "Aditi Rao", { title: "Chief Executive Officer" }),
        person("dev", "Dev Kulkarni", { title: "", role: "manager", departmentId: "d2" }),
        person("old", "Vani Shah", { active: false }),
      ],
      departments: [{ id: "d1", name: "Operations" }, { id: "d2", name: "Finance" }],
    },
  };
};

let root: Root;
let list: PeopleList;
function Probe() {
  const now = usePeopleList();
  useLayoutEffect(() => {
    list = now;
  });
  return null;
}
const show = (role?: string) => {
  if (role) env.w = workspace(role);
  return act(async () => root.render(createElement(Probe)));
};
const change = (does: () => void) => act(async () => does());
const names = () => list.rows.map(({ name }) => name);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  env.read = {
    data: { invitations: [invitation("i1", "new@schach.demo"), invitation("i2", "late@schach.demo", { status: "expired" })] },
    error: "", ready: true, retry: vi.fn(),
  };
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(async () => root.unmount()));

describe("rows", () => {
  it("shows the people, then yourself, then the invited ones, for a leader", async () => {
    await show("founder");
    expect(names()).toEqual([
      "Aditi Rao", "Dev Kulkarni", "Vani Shah", "Rohan Mehta (you)", "late@schach.demo", "new@schach.demo",
    ]);
    expect(list.rows.map(({ status }) => status)).toEqual([
      undefined, undefined, "inactive", undefined, "expired", "invited",
    ]);
    // The picture takes its letters from the name alone
    expect(list.rows[3].person).toEqual({ id: "me", name: "Rohan Mehta" });
  });

  it("asks for no invitations and shows none without the role, also when the answer of before is still here", async () => {
    await show("member");
    expect(env.asked).toHaveBeenLastCalledWith("/invitations?status=pending", false);
    expect(list.leader).toBe(false);
    expect(names()).toEqual(["Aditi Rao", "Dev Kulkarni", "Vani Shah", "Rohan Mehta (you)"]);
    expect(list.invitations.state).toBe("ready");
  });

  it("writes the job, or the role without a job, and tells two people with one name apart", async () => {
    env.w = workspace("member");
    env.w.work.people.push(
      person("a1", "Amit Kumar", { employeeId: "E-7" }),
      person("a2", "Amit Kumar"),
    );
    await show();
    const second = Object.fromEntries(list.rows.map((row) => [row.id, row.second]));
    expect(second.aditi).toBe("Chief Executive Officer");
    expect(second.dev).toBe("Manager");
    expect(second.a1).toBe("Engineer, E-7");
    expect(second.a2).toBe("Engineer, a2@schach.demo");
  });

  it("shows no invitation for somebody who is a member already", async () => {
    env.read.data = {
      invitations: [invitation("i1", "DEV@schach.demo"), invitation("i2", "new@schach.demo", { employeeName: "Asha Rao" })],
    };
    await show("founder");
    expect(names()).toEqual(["Aditi Rao", "Dev Kulkarni", "Vani Shah", "Rohan Mehta (you)", "Asha Rao"]);
  });

  it("is empty while the access is checked", async () => {
    env.w = { ...workspace("founder"), foreground: false };
    await show();
    expect(list.work).toBeNull();
    expect(list.rows).toEqual([]);
    expect(list.count).toBe("");
  });

  it("says when the invitations are on the way or failed", async () => {
    env.read = { data: null, error: "", ready: false, retry: vi.fn() };
    await show("ceo");
    expect(list.invitations.state).toBe("loading");
    env.read = { ...env.read, error: "No answer" };
    await show();
    expect(list.invitations.state).toBe("failed");
    expect(names()).toHaveLength(4);
  });
});

describe("search and filters", () => {
  it("finds by name, email and job, and clears", async () => {
    await show("founder");
    await change(() => list.setSearch("  ADITI "));
    expect(names()).toEqual(["Aditi Rao"]);
    await change(() => list.setSearch("dev@schach"));
    expect(names()).toEqual(["Dev Kulkarni"]);
    await change(() => list.setSearch("nobody"));
    expect(names()).toEqual([]);
    expect(list.narrowed).toBe(true);
    await change(() => list.clear());
    expect(names()).toHaveLength(6);
    expect(list.narrowed).toBe(false);
  });

  it("finds members and invited people by employee ID", async () => {
    env.w = workspace("founder");
    env.w.work.people[2].employeeId = "OPS/22";
    env.read.data = { invitations: [invitation("i1", "new@schach.demo", { employeeId: "OPS/21" })] };
    await show();
    await change(() => list.setSearch("ops/21"));
    expect(names()).toEqual(["new@schach.demo"]);
    await change(() => list.setSearch("ops/22"));
    expect(names()).toEqual(["Dev Kulkarni"]);
  });

  it("filters by status and department together", async () => {
    await show("founder");
    await change(() => list.setFilters({ departmentId: "d2", status: "active" }));
    expect(names()).toEqual(["Dev Kulkarni"]);
    expect(list.filterCount).toBe(2);
    await change(() => list.setFilters({ departmentId: "", status: "expired" }));
    expect(names()).toEqual(["late@schach.demo"]);
  });

  it("forgets a filter for invited people when the role is gone", async () => {
    await show("founder");
    await change(() => list.setFilters({ departmentId: "", status: "invited" }));
    expect(names()).toEqual(["new@schach.demo"]);
    await show("member");
    expect(names()).toHaveLength(4);
    expect(list.filterCount).toBe(0);
  });
});

describe("the count", () => {
  it("counts the active people of the company when the reader sees all of them", async () => {
    for (const role of ["founder", "ceo", "admin", "viewer"]) {
      await show(role);
      expect(list.count).toBe("3 people in Schach Engineers");
    }
  });

  it("says something else when the server gives only a part", async () => {
    for (const role of ["head", "manager", "finance", "member"]) {
      await show(role);
      expect(list.count).toBe("2 people you work with");
    }
    env.w.work.people = env.w.work.people.slice(0, 2);
    env.w = { ...env.w, work: { ...env.w.work } };
    await show();
    expect(list.count).toBe("1 person you work with");
  });
});

it("lets nobody give a role above the own one, and only a founder makes a founder", () => {
  expect(grantableRoles("founder")).toContain("founder");
  expect(grantableRoles("ceo")).not.toContain("founder");
  expect(grantableRoles("admin")).not.toContain("ceo");
  expect(grantableRoles("unknown")).toEqual([]);
  expect(["founder", "ceo", "admin"].every(isLeader)).toBe(true);
  expect(["head", "manager", "finance", "member", "viewer", undefined].some(isLeader)).toBe(false);
});
