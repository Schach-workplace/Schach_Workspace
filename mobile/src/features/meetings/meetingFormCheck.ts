// M9-T06.3: the limits of the server, checked before sending, in the order of the form. The strip names the first one.
import {
  MEETING_WEEKDAYS,
  meetingDurationProblem,
  meetingRecurrencePreview,
  resolveWallTime,
  type MeetingForm,
  type MeetingWeekday,
} from "../../../../shared/communication/meetings";
import { weekdayName } from "../../ui/MonthGrid";
import { shiftDate } from "../../workDates";
import { MEETING_INVITE_LIMIT } from "./useRoomMembers";

export type MeetingField = "people" | "title" | "about" | "start" | "length" | "days" | "ends" | "every" | "chat";
export type MeetingIssue = {
  field: MeetingField;
  note: string; // in the strip: "Title is missing"
  error: string; // at the field: "Give the meeting a title."
  missing?: boolean; // not wrong, only not filled in yet: the field says it after the first try
};

const LAST_DAY = 731; // two years
const bytes = (words: string) => new TextEncoder().encode(words).length;
const whole = (value: number | string, min: number, max: number) =>
  /^\d+$/.test(String(value)) && Number(value) >= min && Number(value) <= max;

export const weekdayOf = (day: string): MeetingWeekday =>
  MEETING_WEEKDAYS[(new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7];
/** The last day on which a series can end. */
export const lastRepeatDay = (first: string) => shiftDate(first, LAST_DAY);

/**
 * @param before the form as it was saved. The first date of a running series may be over, so only a new start is checked
 */
export function meetingIssues(form: MeetingForm, now: number, before?: MeetingForm): MeetingIssue[] {
  const issues: MeetingIssue[] = [];
  if (form.inviteeIds.length > MEETING_INVITE_LIMIT)
    issues.push({
      field: "people",
      note: "Too many people",
      error: `Invite at most ${MEETING_INVITE_LIMIT} people. You have chosen ${form.inviteeIds.length}.`,
    });
  const title = form.title.trim();
  if (!title) issues.push({ field: "title", note: "Title is missing", error: "Give the meeting a title.", missing: true });
  else if (/[\r\n]/.test(title)) issues.push({ field: "title", note: "Check the title", error: "Write the title on one line." });
  else if (bytes(title) > 200) issues.push({ field: "title", note: "Title is too long", error: "Write a shorter title." });
  if (bytes(form.description) > 2000)
    issues.push({ field: "about", note: "Text is too long", error: "Write a shorter text, up to 2000 characters." });

  const lasts = meetingDurationProblem(form.durationMinutes)
    ? [{ field: "length", note: "Check how long it lasts", error: "Choose from 5 to 1440 minutes." } as const]
    : [];
  if (form.kind === "instant") return [...issues, ...lasts];

  const moved =
    !before || form.date !== before.date || form.time !== before.time || form.timeZone !== before.timeZone;
  const start = resolveWallTime(`${form.date}T${form.time}`, form.timeZone);
  if (!start)
    issues.push({ field: "start", note: "Start is missing", error: "Choose the day and the time.", missing: true });
  else if (moved && start.ms <= now)
    issues.push({ field: "start", note: "This time is over", error: "This time is over. Choose a later one." });
  issues.push(...lasts);
  if (form.kind !== "recurring" || !start) return issues;

  const days = form.byDay.length ? form.byDay : [weekdayOf(form.date)];
  if (!whole(form.interval, 1, 30))
    issues.push({ field: "every", note: "Check how often", error: "Write a number from 1 to 30." });
  if (form.frequency === "weekly" && !days.includes(weekdayOf(form.date)))
    issues.push({
      field: "days",
      note: "Check the days",
      error: `The first day is a ${weekdayName(form.date)}. Choose it here too, or start on another day.`,
    });
  if (form.end === "count" && !whole(form.count, 1, 200))
    issues.push({ field: "ends", note: "Check the end", error: "Write a number from 1 to 200." });
  if (form.end === "until" && !form.until)
    issues.push({ field: "ends", note: "Last day is missing", error: "Choose the last day.", missing: true });
  else if (form.end === "until" && (form.until < form.date || form.until > lastRepeatDay(form.date)))
    issues.push({ field: "ends", note: "Check the end", error: "Choose a last day after the first one, within two years." });
  if (!before && !issues.some(({ field }) => ["every", "days", "ends"].includes(field)))
    issues.push(...previewIssues(meetingRecurrencePreview({ ...form, conversationId: "any", title: "any", inviteeIds: [] })));
  return issues;
}

/** The preview counts the dates as the server does. When that does not work, it is a sentence without a last date. */
export function previewIssues(preview = ""): MeetingIssue[] {
  if (/retained dates/.test(preview))
    return [{ field: "ends", note: "Too few dates", error: "The series has as many dates already. Write a greater number." }];
  if (/at most 200|two-year/.test(preview))
    return [
      {
        field: "ends",
        note: "Too many dates",
        error: "A meeting can repeat 200 times, for two years at most. Choose an earlier end.",
      },
    ];
  return [];
}
