// M9-T07.2: which meeting stands in which group of the list, and the words of its row. Every date of a series is
// a row of its own. All times are in the time of the person who looks. The app and the website use it.
import {
  MAX_MEETING_RANGE_DAYS,
  canJoinNow,
  canRespondToOccurrence,
  occurrenceDays,
  occurrenceStatus,
  wallTimeIn,
  type MeetingOccurrence,
  type MeetingResponse,
} from "./meetings";
import { dayLabel, monthLabel, weekdayName } from "../dayNames";

/** What a person answered, on every page of the app and the website. */
export const answerWords: Record<MeetingResponse, string> = {
  needs_action: "No answer yet",
  accepted: "Going",
  tentative: "Maybe",
  declined: "Not going",
};

const dateIn = (now: number, zone: string) => wallTimeIn(now, zone).slice(0, 10);
const shiftDate = (day: string, days: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

interface MeetingChat {
  kind: string;
  title?: string;
  peerId?: string;
  peerName?: string;
}

/** The server sends the number of people. It shows as soon as the shared parser passes it on. */
export type ListMeeting = MeetingOccurrence & { invitedCount?: number };
export type MeetingSide = "next" | "past";

/** The days of one reading: today and the days after or before it. The server takes 62 days at most. */
export function windowOf(side: MeetingSide, today: string, step = 0): { from: string; to: string } {
  const away = step * MAX_MEETING_RANGE_DAYS;
  if (side === "next") {
    const from = shiftDate(today, away);
    return { from, to: shiftDate(from, MAX_MEETING_RANGE_DAYS - 1) };
  }
  const to = shiftDate(today, -away);
  return { from: shiftDate(to, 1 - MAX_MEETING_RANGE_DAYS), to };
}

/** "Thu 24 Dec", with the year only when it is another one. */
export function shortDay(day: string, today: string): string {
  const label = dayLabel(day);
  return day.slice(0, 4) === today.slice(0, 4) ? label.slice(0, -5) : label;
}
/** "Thursday 24" */
export const weekdayAndNumber = (day: string) => `${weekdayName(day)} ${Number(day.slice(8))}`;

function clock(local: string) {
  const [hour, minute] = local.slice(11).split(":");
  return { time: `${Number(hour) % 12 || 12}:${minute}`, half: Number(hour) < 12 ? "am" : "pm" };
}

type Times = Pick<MeetingOccurrence, "startAt" | "endAt">;

/** "4:30 to 5:00 pm". A meeting over midnight says the day of its end. */
export function meetingTimes(o: Times, zone: string, today: string): string {
  const startLocal = wallTimeIn(Date.parse(o.startAt), zone);
  const endLocal = wallTimeIn(Date.parse(o.endAt), zone);
  const start = clock(startLocal);
  const end = clock(endLocal);
  const endDay = endLocal.slice(0, 10);
  if (endDay !== startLocal.slice(0, 10))
    return `${start.time} ${start.half} to ${shortDay(endDay, today)}, ${end.time} ${end.half}`;
  return `${start.time}${start.half === end.half ? "" : ` ${start.half}`} to ${end.time} ${end.half}`;
}

/** What is special about a date: "Cancelled", "Moved". */
export function meetingMarks(o: MeetingOccurrence, now: number): string[] {
  if (occurrenceStatus(o, now) === "cancelled") return ["Cancelled"];
  return [o.overridden ? "Moved" : "", o.canTakeOver ? "Organizer is gone" : ""].filter(Boolean);
}

// --- Groups -----------------------------------------------------------------------------------------------

export interface MeetingGroup {
  key: string;
  title: string;
  /** Today or the day beside it: the title says the day, so the rows say only the time. */
  near: boolean;
  rows: ListMeeting[];
}

const isOver = (o: MeetingOccurrence, now: number) =>
  occurrenceStatus(o, now) === "ended" || Date.parse(o.endAt) <= now;

function groupOf(day: string, side: MeetingSide, today: string): Omit<MeetingGroup, "rows"> {
  if (day === today) return { key: "today", title: "Today", near: true };
  const month = { key: day.slice(0, 7), title: monthLabel(day), near: false };
  if (side === "past")
    return day === shiftDate(today, -1)
      ? { key: "yesterday", title: `Yesterday, ${weekdayAndNumber(day)}`, near: true }
      : month;
  if (day === shiftDate(today, 1)) return { key: "tomorrow", title: `Tomorrow, ${weekdayAndNumber(day)}`, near: true };
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const sunday = shiftDate(today, 6 - weekday);
  if (day <= sunday) return { key: "this-week", title: "This week", near: false };
  if (day <= shiftDate(sunday, 7)) return { key: "next-week", title: "Next week", near: false };
  return month;
}

/** Coming up: the next meeting first. Past: the last one first. */
export function groupMeetings(
  meetings: readonly ListMeeting[],
  side: MeetingSide,
  { zone, now }: { zone: string; now: number },
): MeetingGroup[] {
  const today = dateIn(now, zone);
  const direction = side === "next" ? 1 : -1;
  // A meeting over midnight can come with two readings
  const rows = [...new Map(meetings.map((o) => [o.id, o])).values()]
    .filter((o) => isOver(o, now) === (side === "past"))
    .sort((a, b) => direction * (Date.parse(a.startAt) - Date.parse(b.startAt)) || a.id.localeCompare(b.id));
  const groups = new Map<string, MeetingGroup>();
  for (const o of rows) {
    const first = occurrenceDays(o, zone)[0];
    if (!first) continue;
    // It began yesterday and still runs: it belongs to today
    const day = side === "next" && first < today ? today : first;
    const group = groupOf(day, side, today);
    const known = groups.get(group.key);
    if (known) known.rows.push(o);
    else groups.set(group.key, { ...group, rows: [o] });
  }
  return [...groups.values()];
}

// --- One row ----------------------------------------------------------------------------------------------

export interface MeetingContext {
  zone: string;
  now: number;
  /** The signed-in person. */
  me: string;
  personName: (id: string) => string | undefined;
  chatOf: (id: string) => MeetingChat | undefined;
}

export interface MeetingFacts {
  title: string;
  /** "4:30 to 5:00 pm, 4 people" */
  second: string;
  oneToOne: boolean;
  join: boolean;
  /** The person has not answered yet. */
  asks: boolean;
}

const peopleWords = (count: number | undefined, near: boolean) => {
  if (!count) return "";
  if (count === 1) return "1 person";
  return near || count === 2 ? `${count} people` : `group of ${count}`;
};

export function peerOf(o: MeetingOccurrence, { chatOf, personName }: Pick<MeetingContext, "chatOf" | "personName">): string {
  const chat = chatOf(o.conversationId);
  if (chat?.kind !== "dm") return "";
  return chat.peerName?.trim() || (chat.peerId && personName(chat.peerId)) || chat.title?.trim() || "";
}

export function meetingFacts(o: ListMeeting, near: boolean, context: MeetingContext): MeetingFacts {
  const { zone, now, me, personName, chatOf } = context;
  const today = dateIn(now, zone);
  const peer = peerOf(o, context);
  const given = o.title?.trim() ?? "";
  const answer = o.response ?? "needs_action";
  const asks = answer === "needs_action" && o.organizerId !== me && canRespondToOccurrence(o, now);
  const host = asks && o.organizerId ? personName(o.organizerId) : "";
  const local = wallTimeIn(Date.parse(o.startAt), zone);
  const start = clock(local);
  return {
    // The app itself writes "Call with" for one to one. A title of the person stays
    title: peer && (!given || /^call with /i.test(given)) ? peer : given || "Meeting",
    second: [
      near ? meetingTimes(o, zone, today) : `${shortDay(local.slice(0, 10), today)}, ${start.time} ${start.half}`,
      host ? `from ${host}` : peopleWords(o.invitedCount, near),
      ...meetingMarks(o, now),
      answer === "tentative" || answer === "declined" ? answerWords[answer] : "",
    ]
      .filter(Boolean)
      .join(", "),
    oneToOne: chatOf(o.conversationId)?.kind === "dm",
    join: canJoinNow(o, now),
    asks,
  };
}

/** Looks in the title, the host and the name of the chat. The server has no search for this list. */
export function matchesSearch(o: ListMeeting, search: string, context: MeetingContext): boolean {
  const words = search.trim().toLocaleLowerCase();
  if (!words) return true;
  return [o.title, o.organizerId && context.personName(o.organizerId), context.chatOf(o.conversationId)?.title, peerOf(o, context)].some(
    (one) => !!one && one.toLocaleLowerCase().includes(words),
  );
}
