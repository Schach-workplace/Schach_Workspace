// U-TASK-02: groups, counts, words and speed of the task list. U-TASK-05: every filter and order of today.
import { describe, expect, it } from "vitest";
import { buildTaskList, dueWords, listTask, noFilters, teamOf, type ListFilters, type ListTask } from "./taskGroups";

// 25 December, 1:30 am in India, and still the 24th in London
const now = new Date("2026-12-24T20:00:00Z");
const zone = "Asia/Kolkata";
const me = { id: "me", role: "manager" };

const task = (id: string, more: Partial<ListTask> = {}): ListTask => ({
  id,
  title: id,
  status: "todo",
  ownerId: "other",
  reviewerId: "other",
  dueDate: "2026-12-26",
  ...more,
});
type Input = Parameters<typeof buildTaskList>[0];
const build = (tasks: ListTask[], more: Partial<Omit<Input, "filters">> & { filters?: Partial<ListFilters> } = {}) =>
  buildTaskList({ tasks, view: "all", team: new Set(), sort: "deadline", me, zone, now, ...more, filters: { ...noFilters, ...more.filters } });
const groupsOf = (list: ReturnType<typeof build>) =>
  Object.fromEntries(list.groups.map(({ title, tasks }) => [title, tasks.map(({ id }) => id)]));
const ids = (list: ReturnType<typeof build>) => list.groups.flatMap(({ tasks }) => tasks.map(({ id }) => id));

describe("groups", () => {
  it("puts each open task in one group, by the day of the company, the oldest first", () => {
    const list = build([
      task("in 8 days", { dueDate: "2027-01-02" }),
      task("in 7 days", { dueDate: "2027-01-01" }),
      task("today", { dueDate: "2026-12-25" }),
      task("yesterday", { dueDate: "2026-12-24" }),
      task("long ago", { dueDate: "2026-11-01", status: "blocked" }),
      task("no date", { dueDate: "" }),
    ]);
    expect(groupsOf(list)).toEqual({
      Late: ["long ago", "yesterday"],
      "Next 7 days": ["today", "in 7 days"],
      Later: ["in 8 days"],
      "No date": ["no date"],
    });
    expect(list.groups.map(({ title }) => title)).toEqual(["Late", "Next 7 days", "Later", "No date"]);
  });

  it("uses another day for a company in another time zone", () => {
    const list = build([task("a", { dueDate: "2026-12-24" })], { zone: "Europe/London" });
    expect(groupsOf(list)).toEqual({ "Next 7 days": ["a"] });
  });

  it("looks at the hour of a task with a time", () => {
    const timed = { deadlineMode: "timed", dueDate: "2026-12-25" };
    const list = build([
      task("passed", { ...timed, dueAt: "2026-12-24T19:59:00Z" }),
      task("to come", { ...timed, dueAt: "2026-12-24T20:01:00Z" }),
    ]);
    expect(groupsOf(list)).toEqual({ Late: ["passed"], "Next 7 days": ["to come"] });
  });

  it("keeps finished and cancelled tasks apart, and never calls them late", () => {
    const list = build([
      task("done", { status: "done", dueDate: "2026-01-01" }),
      task("cancelled", { status: "cancelled", dueDate: "2026-01-02" }),
    ]);
    expect(list.groups).toEqual([]);
    expect(list.finished.map(({ id }) => id)).toEqual(["done", "cancelled"]);
    expect(list.counts.all).toBe(0);
  });

  it("has one list without date groups in another order", () => {
    const tasks = [
      task("b", { priority: "low", createdAt: "2026-12-03", dueDate: "2026-01-01" }),
      task("a", { priority: "critical", createdAt: "2026-12-01" }),
      task("c", { priority: "high", createdAt: "2026-12-02", dueDate: "" }),
    ];
    expect(groupsOf(build(tasks, { sort: "title" }))).toEqual({ "By title": ["a", "b", "c"] });
    expect(groupsOf(build(tasks, { sort: "priority" }))).toEqual({ "By priority": ["a", "c", "b"] });
    expect(groupsOf(build(tasks, { sort: "newest" }))).toEqual({ "Newest first": ["b", "c", "a"] });
  });
});

describe("views and their numbers", () => {
  const tasks = [
    task("mine", { ownerId: "me" }),
    task("I check it later", { reviewerId: "me" }),
    task("waits for me", { status: "in_review", reviewerId: "me" }),
    task("waits for another person", { status: "in_review" }),
    task("my own, nobody reviews own work", { status: "in_review", ownerId: "me", reviewerId: "me" }),
    task("finished", { status: "done", ownerId: "me", reviewerId: "me" }),
  ];

  it("shows as many open tasks as the number says", () => {
    const numbers = { mine: 4, all: 5, review: 1 };
    for (const view of ["mine", "all", "review"] as const) {
      const list = build(tasks, { view });
      expect(list.counts).toEqual(numbers);
      expect(ids(list)).toHaveLength(numbers[view]);
    }
  });

  it("shows under To review only what waits for this person", () => {
    expect(ids(build(tasks, { view: "review" }))).toEqual(["waits for me"]);
    expect(build(tasks, { me: { id: "me", role: "viewer" } }).counts.review).toBe(0);
  });

  it("shows own work and work to check under My tasks", () => {
    const list = build(tasks, { view: "mine" });
    expect(ids(list)).not.toContain("waits for another person");
    expect(list.finished.map(({ id }) => id)).toEqual(["finished"]);
  });

  it("counts with the filters that are set", () => {
    expect(build(tasks, { filters: { ownerId: "me" } }).counts).toEqual({ mine: 2, all: 2, review: 0 });
  });
});

describe("filters", () => {
  const tasks = [
    task("late", { dueDate: "2026-12-20", status: "blocked", priority: "high" }),
    task("today", { dueDate: "2026-12-25", status: "in_progress", projectId: "p1" }),
    task("later", { dueDate: "2027-02-01", departmentId: "d1", ownerId: "anna" }),
    task("open end", { dueDate: "", status: "backlog" }),
    task("gone", { status: "cancelled" }),
  ];
  const found = (filters: Partial<ListFilters>, team?: Set<string>) => {
    const list = build(tasks, { filters, team });
    return [...ids(list), ...list.finished.map(({ id }) => id)];
  };

  it.each<[Partial<ListFilters>, string[]]>([
    [{ status: "blocked" }, ["late"]],
    [{ status: "in_progress" }, ["today"]],
    [{ status: "cancelled" }, ["gone"]],
    [{ priority: "high" }, ["late"]],
    [{ due: "overdue" }, ["late"]],
    [{ due: "today" }, ["today"]],
    [{ due: "soon" }, ["today"]],
    [{ due: "none" }, ["open end"]],
    [{ projectId: "p1" }, ["today"]],
    [{ departmentId: "d1" }, ["later"]],
    [{ ownerId: "anna" }, ["later"]],
    [{ due: "overdue", projectId: "p1" }, []],
  ])("%o", (filters, expected) => {
    expect(found(filters)).toEqual(expected);
  });

  it("My team keeps the tasks of the team", () => {
    expect(found({ team: true }, new Set(["anna"]))).toEqual(["later"]);
  });
});

describe("My team", () => {
  const person = (id: string, more = {}) => ({ id, role: "member", departmentId: "d1", managerId: "", active: true, ...more });
  const people = [
    person("boss", { managerId: "me" }),
    person("worker", { managerId: "boss", departmentId: "d2" }),
    person("left", { managerId: "me", active: false }),
    person("neighbour"),
  ];
  const team = (role: string, departmentId = "d1") => {
    const self = person("me", { role, departmentId });
    return [...teamOf({ me: self, people: [self, ...people] })];
  };

  it("is the own department of a head", () => expect(team("head")).toEqual(["boss", "neighbour"]));
  it("is everybody who reports to a manager, also through others", () => expect(team("manager")).toEqual(["boss", "worker"]));
  it("is not the whole company for a leader", () => expect(team("founder")).toEqual(["boss", "worker"]));
  it("is empty for a member, a viewer and a head without a department", () => {
    expect(team("member")).toEqual([]);
    expect(team("viewer")).toEqual([]);
    expect(team("head", "")).toEqual([]);
  });
});

describe("words for the date", () => {
  const words = (more: Partial<ListTask>) => dueWords(task("a", more), zone, now);

  it.each<[string, string, boolean]>([
    ["2026-12-22", "3 days late", true],
    ["2026-12-24", "1 day late", true],
    ["2026-12-25", "Today", false],
    ["2026-12-26", "Tomorrow", false],
    ["2026-12-27", "Sun 27 Dec", false],
    ["2027-01-02", "Sat 2 Jan 2027", false],
    ["", "No date", false],
  ])("%s: %s", (dueDate, text, late) => {
    expect(words({ dueDate })).toEqual({ text, late });
  });

  it("tells the time in the zone of the company", () => {
    const timed = { deadlineMode: "timed", dueDate: "2026-12-25" };
    expect(words({ ...timed, dueAt: "2026-12-25T11:00:00Z" })).toEqual({ text: "Today, 4:30 pm", late: false });
    expect(words({ ...timed, dueAt: "2026-12-24T19:30:00Z" })).toEqual({ text: "Late since 1:00 am", late: true });
    // 11:30 pm of the 23rd in India
    expect(words({ ...timed, dueDate: "2026-12-23", dueAt: "2026-12-23T18:00:00Z" })).toEqual({ text: "2 days late", late: true });
  });

  it("does not call a finished task late", () => {
    expect(words({ dueDate: "2026-12-22", status: "done" })).toEqual({ text: "Tue 22 Dec", late: false });
  });
});

it("reads a saved task that misses the owner and the date", () => {
  const list = build([listTask({ id: "saved", title: "Saved", status: "todo" })]);
  expect(groupsOf(list)).toEqual({ "No date": ["saved"] });
});

it("needs less than 50 ms for 2,000 tasks", () => {
  const statuses = ["todo", "in_progress", "blocked", "in_review", "done"];
  const many = Array.from({ length: 2000 }, (_, index) =>
    task(`t${index}`, {
      status: statuses[index % 5],
      ownerId: index % 3 ? "other" : "me",
      dueDate: index % 7 ? `2026-12-${String((index % 28) + 1).padStart(2, "0")}` : "",
      description: "Some words about what must be done. ".repeat(5),
    }),
  );
  build(many);
  // The best of a few runs: another program on the computer must not break the test
  const best = Math.min(
    ...Array.from({ length: 5 }, () => {
      const from = performance.now();
      build(many);
      return performance.now() - from;
    }),
  );
  expect(best).toBeLessThan(50);
});
