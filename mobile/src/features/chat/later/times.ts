// M7-T18.2: times, time zones and reasons of a message that is sent later, in simple words.
import { deviceTimeZone, localTimeIn } from "../../../../../shared/communication/scheduling";
import { dayLabel } from "../../../ui/MonthGrid";
import { timeLabel } from "../../../ui/TimeField";
import { companyDate, shiftDate } from "../../../workDates";

export const INDIA = "Asia/Kolkata";
/** Android still names the zone of India after Calcutta. */
const known = (zone: string) => (zone === "Asia/Calcutta" ? INDIA : zone);
export const phoneZone = () => known(deviceTimeZone());

const PLACES: Readonly<Record<string, string>> = {
  [INDIA]: "India",
  "Asia/Dubai": "United Arab Emirates",
  "Asia/Singapore": "Singapore",
  "Europe/London": "United Kingdom",
  "America/New_York": "US East",
  "America/Los_Angeles": "US West",
  "Australia/Sydney": "Australia",
  UTC: "World time (UTC)",
};
const COMMON = Object.keys(PLACES).filter((zone) => zone !== "UTC");

/** "India", or the city of a zone that is not in the list. */
export function zoneName(zone: string): string {
  const name = known(zone);
  return Object.hasOwn(PLACES, name) ? PLACES[name] : (name.split("/").at(-1) ?? name).replaceAll("_", " ");
}

/** India first, then the zones of the company, the phone and the message, then the common ones. */
export function zoneChoices(...own: (string | undefined)[]): string[] {
  return [...new Set([INDIA, ...own.filter((zone): zone is string => !!zone).map(known), ...COMMON])];
}

/** "Today, 4:00 pm", "Tomorrow, 9:00 am", "Wed 30 Dec, 9:00 am", on the clock of that zone. */
export function whenWords(at: string, zone: string, now: Date): string {
  if (Number.isNaN(Date.parse(at))) return "";
  const [day = "", time = ""] = localTimeIn(at, zone).split("T");
  const today = companyDate(now, zone);
  const name = day === today ? "Today" : day === shiftDate(today, 1) ? "Tomorrow" : dayLabel(day);
  return `${name}, ${timeLabel(time)}`;
}

/** The time in its own zone, and on this phone too when that is another one. */
export function sendTimeWords(at: string, zone: string, now: Date): string {
  const phone = phoneZone();
  const words = whenWords(at, zone, now);
  if (localTimeIn(at, zone) === localTimeIn(at, phone)) return words;
  return `${words}, ${zoneName(zone)} time (on this phone ${whenWords(at, phone, now)})`;
}

const NOT_SENT: Readonly<Record<string, string>> = {
  not_allowed: "You could not write in this chat at that time.",
  room_unavailable: "You were not in this chat any more.",
  account_inactive: "Your account was not active at that time.",
  access_changed: "Your rights in this chat changed after you wrote it. Send it again if it still fits.",
  reply_unavailable: "The message you answered is not there any more.",
  mention_unavailable: "A person you named is not in this chat any more.",
  rejected: "The server does not take this message. Copy the text and send it again.",
  external_shared: "People from outside the company can read this chat now. Check the text, then send it again.",
  conflict: "Another message with the same number was sent already.",
  delivery_failed: "The server tried several times and could not send it.",
};
export const NOT_SENT_REASONS = Object.keys(NOT_SENT);

/** Why a message was not sent, in one or two short sentences. */
export function notSentWords(reason?: string): string {
  return reason && Object.hasOwn(NOT_SENT, reason) ? NOT_SENT[reason] : "The server did not say why. Copy the text and send it again.";
}
