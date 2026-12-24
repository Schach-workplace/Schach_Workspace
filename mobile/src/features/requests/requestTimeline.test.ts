// U-REQ-01: start values and rules of the timeline.
import { describe, expect, it } from "vitest";
import { choosePerson, firstTimeline, isLate, timelineBody, timelineProblems } from "./requestTimeline";
import type { RequestPerson } from "./useWorkRequests";

const TODAY = "2026-12-24";
const person = (id: string, remainingHours: number, capacityHours = 40): RequestPerson => ({
  id, name: id, openTasks: 1, remainingHours, capacityHours, nextDue: "", lastDue: "", overdue: 0,
});
const start = firstTimeline([person("free", 0), person("busy", 60)], "2026-12-31", TODAY);

describe("start values", () => {
  it("takes the person with the least work, today and the needed date", () => {
    expect(start).toEqual({
      personId: "free", start: TODAY, due: "2026-12-31", hours: "4", reason: "", requesterChecks: true,
    });
  });
  it("gives a week when no date is needed, and nobody when the team is empty", () => {
    expect(firstTimeline([], "", TODAY)).toMatchObject({ personId: "", due: "2026-12-31" });
  });

  it("is never ready before it starts, also when the needed date is over", () => {
    expect(firstTimeline([], "2026-12-01", TODAY)).toMatchObject({ start: TODAY, due: TODAY });
  });
});

describe("the start moves with the load", () => {
  it("waits until the work of the person is done, and moves the delivery only when it must", () => {
    // 60 of 40 hours a week are one week and a half
    expect(choosePerson(start, person("busy", 60), TODAY)).toMatchObject({
      personId: "busy", start: "2027-01-04", due: "2027-01-04",
    });
    expect(choosePerson(start, person("half", 20), TODAY)).toMatchObject({ start: "2026-12-28", due: "2026-12-31" });
  });
  it("starts today without a known capacity, and at most half a year later", () => {
    expect(choosePerson(start, person("none", 60, 0), TODAY).start).toBe(TODAY);
    expect(choosePerson(start, person("full", 99_999), TODAY).start).toBe("2027-06-22");
  });
});

describe("rules", () => {
  const fields = (more: object, neededBy = "2026-12-31") =>
    timelineProblems({ ...start, ...more }, neededBy).map(({ field }) => field);

  it("has nothing to say about the start values", () => expect(fields({})).toEqual([]));
  it("needs a reason only when it is later than needed", () => {
    expect(isLate("2027-01-01", "2026-12-31")).toBe(true);
    expect(isLate("2026-12-31", "2026-12-31")).toBe(false);
    expect(fields({ due: "2027-01-01", reason: "  " })).toEqual(["reason"]);
    expect(fields({ due: "2027-01-01", reason: "Other work first." })).toEqual([]);
    expect(fields({ due: "2027-01-01" }, "")).toEqual([]);
  });
  it("takes hours from 0 to 10,000", () => {
    for (const hours of ["0", "2.5", "10000"]) expect(fields({ hours })).toEqual([]);
    for (const hours of ["-1", "10001", "four"]) expect(fields({ hours })).toEqual(["hours"]);
  });
  it("needs a person and two dates in the right order", () => {
    expect(fields({ personId: "", start: "", due: "" })).toEqual(["personId", "start", "due"]);
    expect(fields({ start: "2026-12-30", due: "2026-12-29" })).toEqual(["due"]);
  });
});

it("sends what the server takes", () => {
  expect(timelineBody({ ...start, hours: "2.5", reason: " Later ", requesterChecks: false }, 3)).toEqual({
    expectedVersion: 3, assigneeId: "free", startDate: TODAY, dueDate: "2026-12-31", estimatedHours: 2.5,
    reason: "Later", requesterReviews: false,
  });
});
