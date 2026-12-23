// U-TASK-04: the next date of a repeating task, and the pair that the server refuses.
import { expect, it } from "vitest";
import { canRepeat, nextRepeatDate, repeat } from "./taskRepeat";

it.each([
  ["2026-12-30", "none", ""],
  ["", "weekly", ""],
  ["2026-12-31", "daily", "2027-01-01"],
  ["2026-12-30", "weekly", "2027-01-06"],
  ["2026-12-15", "monthly", "2027-01-15"],
  ["2027-01-31", "monthly", "2027-02-28"],
  ["2028-01-31", "monthly", "2028-02-29"],
  ["2027-02-28", "monthly", "2027-03-28"],
  ["2027-03-31", "monthly", "2027-04-30"],
])("%s, %s: %s", (date, recurrence, next) => {
  expect(nextRepeatDate(date, recurrence)).toBe(next);
});

it("refuses a time together with a repetition, and nothing else", () => {
  const refused = ["all_day", "timed"].flatMap((mode) =>
    repeat.filter(({ id }) => !canRepeat(mode, id)).map(({ id }) => `${mode} ${id}`),
  );
  expect(refused).toEqual(["timed daily", "timed weekly", "timed monthly"]);
});
