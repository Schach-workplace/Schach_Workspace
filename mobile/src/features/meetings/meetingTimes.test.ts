import { expect, it, vi } from "vitest";
import { dayWords, joinFromWords, lengthWords, momentWords, spanWords, startNotes } from "./meetingTimes";

vi.mock("../../ui/MonthGrid", () => ({
  dayLabel: (day: string) =>
    ({ "2026-12-30": "Wed 30 Dec 2026", "2027-01-02": "Sat 2 Jan 2027" })[day] ?? day,
}));
vi.mock("../../ui/TimeField", () => ({
  timeLabel: (time: string) => {
    const hour = Number(time.slice(0, 2));
    return `${hour % 12 || 12}${time.slice(2)} ${hour < 12 ? "am" : "pm"}`;
  },
}));

const zone = "Asia/Kolkata";
const now = Date.parse("2026-12-24T06:00:00Z"); // 11:30 am

it("names the day, and the year only when it is another one", () => {
  expect(dayWords("2026-12-24", "2026-12-24")).toBe("Today");
  expect(dayWords("2026-12-25", "2026-12-24")).toBe("Tomorrow");
  expect(dayWords("2026-12-30", "2026-12-24")).toBe("Wed 30 Dec");
  expect(dayWords("2027-01-02", "2026-12-24")).toBe("Sat 2 Jan 2027");
});

it("uses the clock of the zone", () => {
  expect(momentWords(Date.parse("2026-12-24T19:00:00Z"), zone, now)).toBe("Tomorrow, 12:30 am");
  expect(momentWords(Date.parse("2026-12-24T19:00:00Z"), "UTC", now)).toBe("Today, 7:00 pm");
});

it.each([
  ["2026-12-24T11:00:00Z", "2026-12-24T11:30:00Z", "Today, 4:30 to 5:00 pm"],
  ["2026-12-24T06:00:00Z", "2026-12-24T07:00:00Z", "Today, 11:30 am to 12:30 pm"],
  ["2026-12-24T18:00:00Z", "2026-12-24T19:00:00Z", "Today, 11:30 pm to tomorrow, 12:30 am"],
])("says from when to when", (startAt, endAt, words) => {
  expect(spanWords({ startAt, endAt }, zone, now)).toBe(words);
});

it("says the own time for another zone, also on the days when the clocks change", () => {
  expect(startNotes("2026-12-24T16:30", zone, zone, now)).toEqual([]);
  expect(startNotes("2026-12-24T16:30", "Europe/London", zone, now)).toEqual(["Your time: Today, 10:00 pm"]);
  // London: one hour is missing on 28 March 2027, and one comes twice on 31 October 2027
  expect(startNotes("2027-03-28T01:30", "Europe/London", "Europe/London", now)).toEqual([
    "The clocks go forward on this day, so 1:30 am does not exist. The meeting starts at 2:30 am.",
  ]);
  expect(startNotes("2027-10-31T01:30", "Europe/London", "UTC", now)).toEqual([
    "The clocks go back on this day, so 1:30 am comes twice. The meeting starts the first time.",
    "Your time: 2027-10-31, 12:30 am",
  ]);
  expect(startNotes("", "Europe/London", zone, now)).toEqual([]);
});

it("says from when a meeting can be joined, inside a sentence", () => {
  expect(joinFromWords("2026-12-24T11:00:00Z", zone, now)).toBe("4:15 pm");
  expect(joinFromWords("2026-12-25T11:00:00Z", zone, now)).toBe("tomorrow, 4:15 pm");
  expect(joinFromWords("2026-12-30T11:00:00Z", zone, now)).toBe("Wed 30 Dec, 4:15 pm");
});

it("says how long", () => {
  expect([15, 60, 90, 120].map(lengthWords)).toEqual(["15 minutes", "1 hour", "1 hour 30 minutes", "2 hours"]);
});
