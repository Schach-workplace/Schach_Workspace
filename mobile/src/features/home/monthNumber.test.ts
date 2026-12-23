// U-HOME-01: the big number, its period, and the pieces of the building.
import { describe, expect, it } from "vitest";
import { monthNumber, monthOf, piecesOf } from "./monthNumber";

const ZONE = "Asia/Kolkata";
const now = new Date("2026-12-23T10:00:00Z");
const task = (dueDate: string | undefined, status = "todo") => ({ dueDate, status });

describe("the number", () => {
  it("counts what is due this month and what of it is done, like the KPI page", () => {
    const tasks = [
      task("2026-12-01", "done"),
      task("2026-12-31"), // later this month counts too
      task("2026-12-10", "blocked"),
      task("2026-12-12", "cancelled"),
      task("2026-11-30", "done"), // finished, but it was due last month
      task("2027-01-01"),
    ];
    expect(monthNumber(tasks, now, ZONE)).toEqual({ done: 1, total: 3, period: "1 to 23 December" });
  });

  it("leaves out tasks without a due date", () => {
    expect(monthNumber([task(""), task(undefined, "done")], now, ZONE)).toMatchObject({ done: 0, total: 0 });
  });

  it("changes the month at midnight in the company, not on the phone", () => {
    const tasks = [task("2026-12-31", "done"), task("2027-01-02")];
    // 18:29 in London is 23:59 in India
    expect(monthNumber(tasks, new Date("2026-12-31T18:29:00Z"), ZONE)).toEqual({ done: 1, total: 1, period: "1 to 31 December" });
    expect(monthNumber(tasks, new Date("2026-12-31T18:30:00Z"), ZONE)).toEqual({ done: 0, total: 1, period: "1 January" });
  });

  it("knows the last day of every month", () => {
    expect(monthOf(new Date("2028-02-10T10:00:00Z"), ZONE)).toEqual({ today: "2028-02-10", first: "2028-02-01", last: "2028-02-29" });
  });
});

describe("the pieces", () => {
  it.each([
    [10, 18, 10, true],
    [0, 5, 0, true],
    [18, 18, 18, false],
    [3, 3, 18, false],
    [35, 36, 17, true], // not everything is done, so the building is not full
    [1, 100, 1, true],
  ])("%i of %i tasks are %i pieces", (done, total, fixed, next) => {
    expect(piecesOf({ done, total })).toEqual({ fixed, next });
  });

  it("has a building without panels when no task is due, or when nobody knows the number", () => {
    expect(piecesOf({ done: 0, total: 0 })).toEqual({ fixed: 0, next: false });
    expect(piecesOf(null)).toEqual({ fixed: 0, next: false });
  });
});
