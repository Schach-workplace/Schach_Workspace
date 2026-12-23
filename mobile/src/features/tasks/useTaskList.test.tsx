// @vitest-environment happy-dom
// C-TASK-07: filters, saved data and the closed group of the task list.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noFilters } from "./taskGroups";
import { useTaskList, type TaskListState } from "./useTaskList";

const env = vi.hoisted(() => ({ w: {} as Record<string, unknown> }));
vi.mock("../shell/WorkspaceProvider", () => ({ useWorkspace: () => env.w }));

const task = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  title: id,
  status: "todo",
  ownerId: "worker",
  reviewerId: "",
  dueDate: "2026-12-24",
  ...more,
});
const person = (id: string, more = {}) => ({
  id,
  name: `Name of ${id}`,
  role: "member",
  departmentId: "d1",
  managerId: "",
  active: true,
  ...more,
});
const fresh = (role: string, tasks: unknown[]) => {
  const me = person("me", { role });
  return {
    company: "c",
    foreground: true,
    saved: null,
    work: {
      me,
      company: { id: "c", timezone: "UTC" },
      people: [me, person("worker", { managerId: "me" })],
      departments: [],
      projects: [{ id: "p1", name: "Launch" }],
      tasks,
    },
  };
};
const copy = (rows: unknown[], cut = false) => ({
  company: "c",
  foreground: false,
  work: null,
  saved: {
    home: { data: { company: { id: "c", timezone: "UTC" }, me: { id: "me", name: "Me", role: "manager" }, people: [{ id: "worker", name: "Saved name" }] }, savedAt: 1, cut: false },
    tasks: { data: { rows }, savedAt: 1, cut },
  },
});

let root: Root;
let list: TaskListState;
function Probe() {
  const state = useTaskList("all");
  useLayoutEffect(() => {
    list = state;
  });
  return null;
}
const render = (w: Record<string, unknown>) => {
  env.w = w;
  return act(async () => root.render(<Probe />));
};
const keys = () => list.entries.map(({ key }) => key);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("filters", () => {
  it("counts every filter that is set, and none after Clear", async () => {
    await render(fresh("manager", [task("a"), task("b", { projectId: "p1", status: "blocked" })]));
    expect(list.filterCount).toBe(0);
    await act(async () => list.setFilters({ ...noFilters, status: "blocked", projectId: "p1" }));
    expect(list.filterCount).toBe(2);
    expect(list.shown.map(({ id }) => id)).toEqual(["b"]);
    expect(list.counts?.all).toBe(1);
    await act(async () => list.setFilters(noFilters));
    expect(list.filterCount).toBe(0);
    expect(list.shown).toHaveLength(2);
  });

  it("has a team for a manager and none for a member", async () => {
    await render(fresh("manager", [task("a")]));
    expect(list.source?.team).toEqual(new Set(["worker"]));
    await render(fresh("member", [task("a")]));
    expect(list.source?.team.size).toBe(0);
  });

  it("does not hide everything behind My team when the team is not known any more", async () => {
    await render(fresh("manager", [task("a"), task("b", { ownerId: "me" })]));
    await act(async () => list.setFilters({ ...noFilters, team: true }));
    expect(list.shown.map(({ id }) => id)).toEqual(["a"]);
    await render(copy([task("a"), task("b", { ownerId: "me" })]));
    expect(list.filterCount).toBe(0);
    expect(list.shown).toHaveLength(2);
  });
});

describe("finished tasks", () => {
  it("are closed, are not among the shown ones, and open with one tap", async () => {
    await render(fresh("manager", [task("a"), task("old", { status: "done" })]));
    expect(keys()).toEqual(["group:week", "a", "group:finished"]);
    expect(list.shown.map(({ id }) => id)).toEqual(["a"]);
    await act(async () => list.finished.setOpen(true));
    expect(keys()).toEqual(["group:week", "a", "group:finished", "old"]);
    expect(list.shown.map(({ id }) => id)).toEqual(["a", "old"]);
  });

  it("show at once when there is nothing else, for example with the filter Cancelled", async () => {
    await render(fresh("manager", [task("a"), task("old", { status: "cancelled" })]));
    await act(async () => list.setFilters({ ...noFilters, status: "cancelled" }));
    expect(keys()).toEqual(["group:finished", "old"]);
    expect(list.finished.canFold).toBe(false);
  });
});

describe("data", () => {
  it("shows the saved tasks while the access is not checked", async () => {
    await render(copy([{ id: "s", title: "Saved", status: "todo", ownerId: "worker" }]));
    expect(keys()).toEqual(["group:noDate", "s"]);
    expect(list.ownerName("worker")).toBe("Saved name");
    expect(list.counts?.all).toBe(1);
  });

  it("says no number when the saved list is not complete", async () => {
    await render(copy([{ id: "s", title: "Saved", status: "todo" }], true));
    expect(list.counts).toBeNull();
  });

  it("has nothing without fresh and without saved data", async () => {
    await render({ company: "c", foreground: false, work: fresh("manager", [task("a")]).work, saved: null });
    expect(list.source).toBeNull();
    expect(list.entries).toEqual([]);
  });

  it("says You for the own tasks", async () => {
    await render(fresh("manager", []));
    expect(list.ownerName("me")).toBe("You");
    expect(list.ownerName("somebody else")).toBeUndefined();
    expect(list.ownerName("")).toBeUndefined();
  });

  it("moves a task to Late when the day ends while the list is open", async () => {
    vi.setSystemTime(new Date("2026-12-24T23:59:30Z"));
    await render(fresh("manager", [task("a")]));
    expect(keys()[0]).toBe("group:week");
    await act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
    expect(keys()[0]).toBe("group:late");
  });
});
