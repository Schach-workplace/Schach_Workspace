// Days and times in the time zone of the demo companies.
export const ZONE = "Asia/Kolkata";
const DAY = 86_400_000;

/** "YYYY-MM-DD", today plus some days. */
export const day = (offset = 0, now = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(now + offset * DAY);

/** "YYYY-MM-DDTHH:MM" of a moment. */
export function localMinute(moment) {
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(moment);
  return `${day(0, moment)}T${time}`;
}

/** An exact moment some days ago, without parts of a second. */
export const daysAgo = (count) => new Date(Date.now() - count * DAY).toISOString().replace(/\.\d+Z$/, "Z");
