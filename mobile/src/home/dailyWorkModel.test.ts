import { expect, it } from "vitest";
import { dailyWork, lateWork } from "./dailyWorkModel";
import type { WorkData, WorkTask } from "../features/shell/workspaceTypes";

const now = new Date("2026-12-22T19:00:00Z");
const task = (id: string, changes: Partial<WorkTask> = {}) => ({
  id, title: id, status: "todo", ownerId: "me", dueDate: "2026-12-23", ...changes,
});
const source = (role: string) => ({
  company: { timezone: "Asia/Kolkata" }, me: { role, id: "me" }, financeScope: "company",
  tasks: [
    task("approved", { status: "done" }),
    task("review", { status: "in_review", ownerId: "colleague", reviewerId: "me" }),
    task("self", { status: "in_review", reviewerId: "me" }),
    task("today"), task("later", { dueDate: "2026-12-24" }),
    task("delay", { status: "blocked", ownerId: "colleague" }),
    task("overdue", { dueDate: "2026-12-22" }),
  ],
  expenses: [
    { id: "self", createdBy: "me", status: "submitted" },
    { id: "pending", createdBy: "colleague", status: "submitted" },
    { id: "paid", createdBy: "colleague", status: "paid" },
  ],
} as unknown as WorkData);

it("uses the company day and separates personal deadlines from independent reviews", () => {
  const result = dailyWork(source("member"), now);
  expect(result.reviews.map(t => t.id)).toEqual(["review"]);
  expect(result.mine.map(t => t.id)).toEqual(["overdue", "today", "later"]);
  expect(result.issues).toEqual([]);
  expect(result.claims).toEqual([]);
});

it("keeps team exceptions distinct and never gives viewers a decision queue", () => {
  const result = dailyWork(source("head"), now);
  expect(result.issues.map(t => t.id)).toEqual(["delay"]);
  const viewer = dailyWork(source("viewer"), now);
  expect(viewer.reviews).toEqual([]);
  expect(viewer.mine).toEqual([]);
  expect(viewer.claims).toEqual([]);
  expect(viewer.issues.map(t => t.id)).toContain("overdue");
});

// U-HOME-03
it("puts the longest late task first, and blocked tasks that are not late after them", () => {
  // It is already 23 December in the company
  const { late, blocked } = lateWork([
    task("next week", { status: "blocked", dueDate: "2026-12-30" }),
    task("no date", { status: "blocked", dueDate: "" }),
    task("two days", { dueDate: "2026-12-21" }),
    task("blocked and late", { status: "blocked", dueDate: "2026-12-19" }),
    task("one day", { status: "in_review", dueDate: "2026-12-22" }),
    task("today"),
    task("this morning", { deadlineMode: "timed", dueAt: "2026-12-22T18:45:00Z" }),
    task("this evening", { deadlineMode: "timed", dueAt: "2026-12-23T12:00:00Z" }),
    task("finished", { status: "done", dueDate: "2026-12-01" }),
    task("cancelled", { status: "cancelled", dueDate: "2026-12-01" }),
  ] as WorkTask[], "Asia/Kolkata", now);
  expect(late.map(t => t.id)).toEqual(["blocked and late", "two days", "one day", "this morning"]);
  expect(blocked.map(t => t.id)).toEqual(["next week", "no date"]);
});

it("excludes a finance user's own claims and respects a narrowed finance scope", () => {
  const work = source("finance");
  expect(dailyWork(work, now).claims.map(t => t.id)).toEqual(["pending"]);
  work.financeScope = "personal";
  expect(dailyWork(work, now).claims).toEqual([]);
});
