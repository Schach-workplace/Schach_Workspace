// M7-T06: the times of a chat in words, in the time of the phone.
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

type Moment = string | number;

/** "4:02 pm", or "" when the time cannot be read. */
export function clockWords(at: Moment): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const hour = date.getHours();
  return `${hour % 12 || 12}:${String(date.getMinutes()).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;
}

/** Names one day: two messages with the same key stand under the same day sign. */
export const dayKey = (at: Moment) => new Date(at).toDateString();

/** "Today", "Yesterday", "Monday, 21 December", in another year "Monday, 21 December 2026". */
export function dayWords(at: Moment, now: Date): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  if (dayKey(at) === now.toDateString()) return "Today";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayKey(at) === yesterday.toDateString()) return "Yesterday";
  const year = date.getFullYear() === now.getFullYear() ? "" : ` ${date.getFullYear()}`;
  return `${DAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}${year}`;
}

/** In the list of chats: "12:26 pm", "Yesterday", "Mon 21 Dec", in another year "Sun 21 Dec 2025". */
export function listTimeWords(at: string | undefined, now: Date): string {
  const clock = at ? clockWords(at) : "";
  if (!at || !clock) return "";
  const day = dayWords(at, now);
  if (day === "Today") return clock;
  if (day === "Yesterday") return day;
  const date = new Date(at);
  const year = date.getFullYear() === now.getFullYear() ? "" : ` ${date.getFullYear()}`;
  return `${DAYS[date.getDay()].slice(0, 3)} ${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)}${year}`;
}

/** As in WhatsApp: "Last seen today at 4:02 pm", "Last seen yesterday at 4:02 pm", "Last seen 21 Dec at 4:02 pm". */
export function lastSeenWords(at: string | undefined, now: Date): string {
  const clock = at ? clockWords(at) : "";
  if (!at || !clock) return "Offline"; // never signed in, or this person may not see it
  const day = dayWords(at, now);
  if (day === "Today" || day === "Yesterday") return `Last seen ${day.toLowerCase()} at ${clock}`;
  const date = new Date(at);
  const year = date.getFullYear() === now.getFullYear() ? "" : ` ${date.getFullYear()}`;
  return `Last seen ${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)}${year} at ${clock}`;
}
