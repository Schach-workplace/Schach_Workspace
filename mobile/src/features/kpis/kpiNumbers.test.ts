// U-KPI-01: each number of the page KPIs with known data, and no division by zero.
import { describe, expect, it } from "vitest";
import type { MeasuredGoal } from "../../../../shared/goals/types";
import {
  finishedOnTime,
  goalWords,
  kpiTasks,
  noFinishedWords,
  taskWords,
  tileDetails,
  workDue,
  type KpiSummary,
} from "./kpiNumbers";

const ZONE = "Asia/Kolkata";
const NOW = new Date("2026-12-23T12:00:00Z"); // 17:30 in the company
const summary: KpiSummary = { accepted: 11, originals: 10, ontime: 8, cohort: 18, done: 10, overdue: 5, blocked: 2 };

const task = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  title: id,
  status: "todo",
  ownerId: "dev",
  projectId: "",
  dueDate: "2026-12-30",
  dueAt: "",
  deadlineMode: "all_day",
  ...more,
});
const tasks = [
  task("later", { projectId: "p1" }),
  task("no date", { dueDate: "", projectId: "p2" }),
  task("late", { dueDate: "2026-12-10", projectId: "p1" }),
  task("late and blocked", { dueDate: "2026-11-20", status: "blocked", ownerId: "me", projectId: "old" }),
  task("late today", { dueDate: "2026-12-23", deadlineMode: "timed", dueAt: "2026-12-23T11:00:00Z" }),
  task("due today", { dueDate: "2026-12-23" }),
  task("review", { status: "in_review" }),
  task("done", { status: "done", dueDate: "2026-12-01" }),
  task("cancelled", { status: "cancelled", dueDate: "2026-12-01" }),
];
const projects = [
  { id: "p1", status: "active" },
  { id: "p2", status: "active" },
  { id: "unused", status: "active" },
  { id: "old", status: "completed" },
];
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);

describe("finished on time", () => {
  it("is the share of the accepted tasks that met their first deadline", () => {
    expect(finishedOnTime(summary)).toEqual({ percent: "80%", words: "8 of 10 accepted tasks", pieces: 8 });
  });

  it("is nothing, not 0%, before the first task is finished", () => {
    expect(finishedOnTime({ originals: 0, ontime: 0 })).toBeNull();
    expect(noFinishedWords({ accepted: 0 })).toBe("No finished work yet");
    expect(noFinishedWords({ accepted: 2 })).toBe("No finished work with a deadline yet");
  });

  it.each([
    [0, 3, "0%", 0],
    [1, 1, "100%", 10],
    [1, 300, "0%", 1],
    [299, 300, "99%", 9],
  ])("%i of %i: full only when it is all", (ontime, originals, percent, pieces) => {
    expect(finishedOnTime({ originals, ontime })).toMatchObject({ percent, pieces });
  });

  it("says one task as one", () => {
    expect(finishedOnTime({ originals: 1, ontime: 1 })?.words).toBe("1 of 1 accepted task");
    expect([taskWords(1), taskWords(0)]).toEqual(["1 task", "0 tasks"]);
  });
});

it("takes the work due this month from the summary, not the work finished this month", () => {
  expect(workDue(summary)).toEqual({ total: 18, accepted: 10, late: 5, blocked: 2 });
});

describe("the four tiles", () => {
  const groups = kpiTasks(tasks, NOW, ZONE);

  it("count open, late, waiting and blocked tasks of any month", () => {
    expect(ids(groups.open)).toEqual([
      "late and blocked",
      "late",
      "late today",
      "due today",
      "later",
      "review",
      "no date",
    ]);
    expect(ids(groups.late)).toEqual(["late and blocked", "late", "late today"]);
    expect(ids(groups.review)).toEqual(["review"]);
    expect(ids(groups.blocked)).toEqual(["late and blocked"]);
  });

  it("follow the day of the company, not of the phone", () => {
    // 24 December, 1:30 in Kolkata
    const late = kpiTasks(tasks, new Date("2026-12-23T20:00:00Z"), ZONE).late;
    expect(ids(late)).toContain("due today");
  });

  it("say where to look", () => {
    expect(tileDetails(groups, projects)).toEqual({
      open: "In 2 active projects",
      late: "2 owners to help",
      review: "Ready for a decision",
      blocked: "Needs support",
    });
  });

  it("have calm words when there is nothing", () => {
    expect(tileDetails(kpiTasks([], NOW, ZONE), [])).toEqual({
      open: "",
      late: "Nothing is late",
      review: "Nothing waits",
      blocked: "Nothing is blocked",
    });
  });
});

describe("a goal", () => {
  const goal = {
    unit: "%",
    baseline: 8,
    target: 3,
    current: 4.8,
    currentMeasurementId: "m1",
    legacyObservedCurrent: null,
    measurementCoverageFrom: "2026-10-01T00:00:00Z",
  } as MeasuredGoal;

  it("shows the value and the way to the target, also when lower is better", () => {
    expect(goalWords(goal)).toEqual({
      value: "4.8%",
      start: "Started at 8%",
      target: "Target 3%",
      percent: expect.closeTo(64),
      way: "64% of the way",
    });
  });

  it("says a long unit once: with the value, or at both ends without a result", () => {
    const partners = { ...goal, unit: "partners", baseline: 0, target: 12, current: 7 };
    expect(goalWords(partners)).toMatchObject({ value: "7 partners", start: "Started at 0", target: "Target 12" });
    expect(goalWords({ ...partners, current: 0, currentMeasurementId: "" })).toMatchObject({
      value: "",
      start: "Started at 0 partners",
      target: "Target 12 partners",
    });
  });

  it("has no value and no bar without a result", () => {
    expect(goalWords({ ...goal, current: 8, currentMeasurementId: "" })).toMatchObject({
      value: "",
      percent: null,
      way: "No result yet.",
    });
  });

  it("does not divide by zero when start and target are the same", () => {
    expect(goalWords({ ...goal, baseline: 3 })).toMatchObject({
      value: "4.8%",
      percent: null,
      way: "We cannot calculate the way, because start and target are the same.",
    });
  });
});
