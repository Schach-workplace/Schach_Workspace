// The words of a day and a month. No parts of the phone here, so that plain code can use them too.
// Days are plain dates ("2026-12-30") that already belong to the company time zone.
// Noon in UTC keeps the same day everywhere.
export const noon = (day: string) => new Date(`${day}T12:00:00Z`);
const shortDay = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const longDay = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" });
const longMonth = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" });

const pick = (format: Intl.DateTimeFormat, day: string, order: Intl.DateTimeFormatPartTypes[]) => {
  if (Number.isNaN(noon(day).getTime())) return day; // no date: show what came, never stop the screen
  const parts = format.formatToParts(noon(day));
  return order.map((type) => parts.find((part) => part.type === type)?.value ?? "").join(" ");
};

// "Wed 30 Dec 2026"
export const dayLabel = (day: string) => pick(shortDay, day, ["weekday", "day", "month", "year"]);
// "Monday"
export const weekdayName = (day: string) => longDay.format(noon(day));
// "December 2026"
export const monthLabel = (month: string) => pick(longMonth, `${month.slice(0, 7)}-01`, ["month", "year"]);
