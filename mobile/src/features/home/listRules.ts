// M3-T02.1: what each list of Home shows, in which order and with which words. Pure: useHomeLists brings
// the answers of the server, HomeScreen the time.
import type { AttentionView } from "../../../../shared/attention/types";
import {
  canJoinNow,
  occurrenceDays,
  occurrenceStatus,
  wallTimeIn,
  type MeetingOccurrence,
} from "../../../../shared/communication/meetings";
import type { PlanningView } from "../../../../shared/planning/types";
import { attentionRoute, type AttentionRoute } from "../../attentionRoute";
import { lateWork } from "../../home/dailyWorkModel";
import { companyDate } from "../../workDates";
import type { SavedMeeting } from "../shell/savedData";
import { dueWords, type ListTask } from "../tasks/taskGroups";
import { firstName } from "./homeParts";

/** Rows of a list on Home. More are behind its link. */
export const MOST_ROWS = 3;

type Person = { id: string; name: string };
/** The company and the time, for all lists. */
export type HomeMoment = {
  company: string;
  zone: string;
  now: Date;
  me: string;
  people: readonly Person[];
};

const lowerFirst = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

// --- Needs you now --------------------------------------------------------------------------------------

/** An item of the Inbox, from the server or from the saved copy. */
export type WaitingItem = Pick<AttentionView, "id" | "title"> &
  Partial<Pick<AttentionView, "ownerName" | "canDecide" | "link" | "dueAt" | "snoozedUntil">> & {
    sourceKind: string;
    sourceId: string;
    kind?: string;
    state?: string;
  };

export type NeedsYou = {
  /** The most urgent one. null: nothing waits. */
  first: {
    id: string;
    title: string;
    action: "Review now" | "Decide" | "Open";
    /** Whose work it is, when the server says it. */
    owner: string;
    /** "Dev waits for your review" */
    waits: string;
    /** "1 day late" */
    late: string;
    /** Empty: only the Inbox can open it. */
    route: AttentionRoute | undefined;
  } | null;
  /** "4 more wait for your answer". Empty: nothing more. */
  others: string;
};

/** An unknown kind of a newer server gets Open, so it never breaks Home. */
export function actionOf(kind = ""): { word: "Review now" | "Decide" | "Open"; waitsFor: string } {
  if (kind.endsWith("_review")) return { word: "Review now", waitsFor: "review" };
  if (kind === "decision" || kind === "intake_triage") return { word: "Decide", waitsFor: "decision" };
  return { word: "Open", waitsFor: "answer" };
}

/** When the item must be answered. The server gives a review no date, but its task has one. */
function dueOf(item: WaitingItem, tasks: ReadonlyMap<string, ListTask>, zone: string) {
  const at = Date.parse(item.dueAt ?? "");
  const task: ListTask | undefined = Number.isFinite(at)
    ? {
        id: item.sourceId, title: item.title, status: "todo", ownerId: "", reviewerId: "",
        dueDate: companyDate(new Date(at), zone), dueAt: item.dueAt!, deadlineMode: "timed",
      }
    : item.sourceKind === "task"
      ? tasks.get(item.sourceId)
      : undefined;
  if (!task?.dueDate) return { task, sort: "9999" };
  const instant = task.deadlineMode === "timed" ? Date.parse(task.dueAt ?? "") : NaN;
  // A whole day ends after every time on it
  return { task, sort: task.dueDate + (Number.isFinite(instant) ? new Date(instant).toISOString() : "~") };
}

export function needsYou(
  items: readonly WaitingItem[],
  { hasMore = false, tasks, cut = false }: {
    hasMore?: boolean;
    tasks: readonly ListTask[] | null;
    /** The saved copy does not have everything, for example no expenses: a number would be wrong. */
    cut?: boolean;
  },
  { company, zone, now, me, people }: HomeMoment,
): NeedsYou {
  const byId = new Map(tasks?.map((task) => [task.id, task]));
  const waiting = items
    .filter(
      ({ canDecide, state, snoozedUntil }) =>
        canDecide && (state ?? "open") === "open" && !(Date.parse(snoozedUntil ?? "") > now.getTime()),
    )
    .map((item) => ({ item, ...dueOf(item, byId, zone) }))
    // The order of the server stays for items with the same date
    .sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0));
  const urgent = waiting[0];
  if (!urgent) return { first: null, others: "" };
  const { item, task } = urgent;
  const { word, waitsFor } = actionOf(item.kind);
  const owner = item.ownerName?.trim() ?? "";
  const own = !owner || owner === people.find(({ id }) => id === me)?.name.trim();
  const due = task && dueWords(task, zone, now);
  const rest = waiting.length - 1;
  return {
    first: {
      id: item.id,
      title: item.title,
      action: word,
      owner,
      waits: own ? `Waits for your ${waitsFor}` : `${firstName(owner)} waits for your ${waitsFor}`,
      late: due?.late ? lowerFirst(due.text) : "",
      route: attentionRoute(company, item.sourceKind, item.sourceId, item.link),
    },
    others: cut
      ? "More may wait for your answer"
      : hasMore
      ? "100 or more wait for your answer"
      : rest > 1
        ? `${rest} more wait for your answer`
        : rest
          ? "1 more waits for your answer"
          : "",
  };
}

// --- Your day -------------------------------------------------------------------------------------------

export type DayMeeting = {
  id: string;
  meetingId: string;
  title: string;
  /** "4:30" and "pm" */
  clock: string;
  half: string;
  /** "In 10 minutes", "Now", "15 minutes" */
  when: string;
  join: boolean;
};
export type YourDayList = { rows: DayMeeting[]; more: number };

/** What Home needs of a meeting. */
export type HomeMeeting = Pick<MeetingOccurrence, "id" | "meetingId" | "startAt" | "endAt" | "state"> &
  Partial<
    Pick<
      MeetingOccurrence,
      "title" | "endedAt" | "meetingState" | "canRsvp" | "response" | "status" | "viewerLocalStart" | "viewerLocalEnd"
    >
  >;

export function savedMeetings(rows: readonly SavedMeeting[]): HomeMeeting[] {
  return rows.flatMap(({ id, meetingId, startAt, endAt, title, endedAt, state, response }) =>
    meetingId
      ? [{
          id, meetingId, startAt, endAt, title, endedAt,
          state: state === "cancelled" ? "cancelled" as const : "scheduled" as const,
          response: response === "declined" ? "declined" as const : undefined,
        }]
      : []);
}

const MINUTE = 60_000;
/** Within this time the minutes until the start show, before it how long the meeting is. */
const SOON = 60;

function lengthWords(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [
    hours ? (hours === 1 ? "1 hour" : `${hours} hours`) : "",
    rest || !hours ? (rest === 1 ? "1 minute" : `${rest} minutes`) : "",
  ].filter(Boolean).join(" ");
}

/** The meetings of today that are not over. Cancelled and declined ones are left out. */
export function yourDay(
  meetings: readonly HomeMeeting[],
  { zone, now }: { zone: string; now: Date },
  { live = true }: { live?: boolean } = {},
): YourDayList {
  const at = now.getTime();
  const today = companyDate(now, zone);
  const open = meetings
    .filter(
      (one) =>
        one.response !== "declined" &&
        one.status !== "cancelled" &&
        one.status !== "ended" &&
        occurrenceStatus(one, at) === "scheduled" &&
        occurrenceDays(one, zone).includes(today),
    )
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  return {
    rows: open.slice(0, MOST_ROWS).map((one) => {
      const start = Date.parse(one.startAt);
      const [hour, minute] = wallTimeIn(start, zone).slice(11).split(":");
      const left = Math.ceil((start - at) / MINUTE);
      return {
        id: one.id,
        meetingId: one.meetingId,
        title: one.title?.trim() || "Meeting",
        clock: `${Number(hour) % 12 || 12}:${minute}`,
        half: Number(hour) < 12 ? "am" : "pm",
        when:
          left <= 0
            ? "Now"
            : left <= SOON
              ? `In ${lengthWords(left)}`
              : lengthWords(Math.round((Date.parse(one.endAt) - start) / MINUTE)),
        // The rule of the server for canJoin. The server says it only for the moment of its answer.
        join: live && canJoinNow(one, at),
      };
    }),
    more: Math.max(0, open.length - MOST_ROWS),
  };
}

// --- Late work ------------------------------------------------------------------------------------------

export type LateRow = { id: string; title: string; owner?: Person; bad: string; who: string };
export type LateList = { title: string; rows: LateRow[]; link: { label: string; late: boolean } | null };

/** null: nothing is late or blocked, so the part is hidden. */
export function lateList(
  tasks: readonly ListTask[],
  { zone, now, me, people }: HomeMoment,
  /** Not every task is here, so no total is said. */
  cut = false,
): LateList | null {
  const { late, blocked } = lateWork(tasks, zone, now);
  const all = [...late, ...blocked];
  if (!all.length) return null;
  return {
    title: blocked.length ? "Late or blocked" : "Late work",
    rows: all.slice(0, MOST_ROWS).map((task) => {
      const due = dueWords(task, zone, now);
      const words = due.late ? due.text : "";
      const owner = people.find(({ id }) => id === task.ownerId);
      return {
        id: task.id,
        title: task.title,
        owner,
        bad: task.status !== "blocked" ? words : words ? `Blocked, ${lowerFirst(words)}` : "Blocked",
        who: task.ownerId === me ? "with you" : owner ? `with ${firstName(owner.name)}` : "",
      };
    }),
    link:
      all.length <= MOST_ROWS
        ? null
        : blocked.length
          ? { label: "See all tasks", late: false }
          : { label: cut ? "See all" : `See all ${late.length}`, late: true },
  };
}

// --- Your team this week --------------------------------------------------------------------------------

export type TeamMember = {
  id: string;
  name: string;
  /** "46 h" */
  hours: string;
  /** 0 to 1 of the ring. */
  share: number;
  tooMuch: boolean;
  /** One sentence for the screen reader. */
  spoken: string;
};
const MOST_PEOPLE = 5;

/** Hours that are still to do, against the own weekly hours of each person (D-HOME-04). */
export function teamWeek(view: Pick<PlanningView, "weeks">): TeamMember[] {
  return (view.weeks[0]?.people ?? [])
    .filter(({ remainingHours }) => Number.isFinite(remainingHours))
    .map((person) => {
      const known = person.capacityState === "recorded_positive" && person.recordedCapacity > 0;
      return { person, known, tooMuch: known && person.remainingHours > person.recordedCapacity };
    })
    .sort(
      (a, b) =>
        Number(b.tooMuch) - Number(a.tooMuch) ||
        b.person.remainingHours - a.person.remainingHours ||
        a.person.name.localeCompare(b.person.name),
    )
    .slice(0, MOST_PEOPLE)
    .map(({ person, known, tooMuch }) => {
      const hours = Math.round(person.remainingHours * 10) / 10;
      return {
        id: person.id,
        name: person.name,
        hours: `${hours} h`,
        share: known ? Math.min(1, Math.max(0, person.remainingHours / person.recordedCapacity)) : 0,
        tooMuch,
        spoken: [
          person.name,
          `${hours} ${hours === 1 ? "hour" : "hours"} left`,
          known ? `${person.recordedCapacity} hours a week` : "weekly hours are not set",
          tooMuch ? "too much work" : "",
        ].filter(Boolean).join(", "),
      };
    });
}
