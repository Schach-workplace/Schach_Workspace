// U-PROJ-01: percent, late, blocked and On time.
import { describe, expect, it } from "vitest";
import { progressByProject, type ProgressProject, type ProgressTask } from "./projectProgress";

const now = new Date("2026-12-24T12:00:00Z");
const task = (status: string, more: Partial<ProgressTask> = {}): ProgressTask => ({
  projectId: "p", status, dueDate: "2026-12-30", ...more,
});
const of = (tasks: ProgressTask[] | null, project: Partial<ProgressProject> = {}) =>
  progressByProject([{ id: "p", status: "active", dueDate: "2027-01-30", ...project }], tasks, "Asia/Kolkata", now).get("p");

describe("percent", () => {
  it("counts the accepted tasks of all tasks of this project", () => {
    expect(of([task("done"), task("todo"), task("cancelled"), task("done", { projectId: "other" })])).toEqual({
      percent: 33, words: "33% done, On time", trouble: false,
    });
  });

  it("says 100% only when everything is accepted", () => {
    expect(of([...Array.from({ length: 299 }, () => task("done")), task("todo")])?.percent).toBe(99);
    expect(of([task("done")])?.percent).toBe(100);
  });

  it("has no number without tasks", () => {
    expect(of([])).toEqual({ percent: null, words: "No tasks yet", trouble: false });
  });

  it("says nothing when the task list is not complete", () => {
    expect(of(null)).toBeUndefined();
  });
});

it("takes the numbers of the server when it sends them", () => {
  const summary = { total: 4, accepted: 1, late: 2, blocked: 0 };
  const words = "25% done, 2 late tasks";
  expect(of(null, { summary })).toEqual({ percent: 25, words, trouble: true });
  // They count more than the tasks on this phone
  expect(of([task("done")], { summary })?.words).toBe(words);
});

describe("what is wrong", () => {
  it("names late and blocked tasks", () => {
    expect(of([task("done"), task("todo", { dueDate: "2026-12-23" })])).toEqual({
      percent: 50, words: "50% done, 1 late task", trouble: true,
    });
    expect(of([task("blocked"), task("blocked", { dueDate: "2026-12-01" })])?.words).toBe(
      "0% done, 1 late task, 2 blocked tasks",
    );
  });

  it("follows the day of the company and the hour of a timed task", () => {
    // 20:00 UTC is already the next day in India
    const evening = new Date("2026-12-24T20:00:00Z");
    const project = [{ id: "p", status: "active" }];
    const today = [task("todo", { dueDate: "2026-12-24" })];
    expect(progressByProject(project, today, "Asia/Kolkata", evening).get("p")?.words).toBe("0% done, 1 late task");
    expect(progressByProject(project, today, "UTC", evening).get("p")?.words).toBe("0% done, On time");
    const timed = { dueDate: "2026-12-24", deadlineMode: "timed", dueAt: "2026-12-24T11:00:00Z" };
    expect(of([task("todo", timed)])?.words).toBe("0% done, 1 late task");
  });

  it("does not call finished or cancelled tasks late", () => {
    const old = { dueDate: "2026-12-01" };
    expect(of([task("done", old), task("cancelled", old)])?.words).toBe("50% done, On time");
  });

  it("is not on time after the end date of the project", () => {
    expect(of([task("todo")], { dueDate: "2026-12-23" })).toEqual({
      percent: 0, words: "0% done, Past its end date", trouble: true,
    });
    expect(of([task("todo")], { dueDate: "2026-12-24" })?.trouble).toBe(false);
    expect(of([task("todo")], { dueDate: "" })?.words).toBe("0% done, On time");
  });

  it.each(["completed", "archived"])("asks nobody for work in a project that is %s", (status) => {
    expect(of([task("done"), task("blocked")], { status, dueDate: "2026-12-01" })).toEqual({
      percent: 50, words: "50% done", trouble: false,
    });
  });
});
