// M9-T03.5: the words of the new meeting pages (G-MEET-D04). The words in shared/communication stay as they
// are, because the web app and the old pages use them.
import type { LobbyMode } from "../../../../shared/communication/meetingLobby";
import type {
  CallKind,
  MeetingKind,
  MeetingRecurrence,
  MeetingResponse,
  MeetingWeekday,
} from "../../../../shared/communication/meetings";
import { formatWorkDate } from "../../workDates";

/** Behind the name of a person. */
export const answerWords: Record<MeetingResponse, string> = {
  needs_action: "No answer yet",
  accepted: "Going",
  tentative: "Maybe",
  declined: "Not going",
};

/** The three buttons under "Will you go?". */
export const answerChoices: readonly { answer: MeetingResponse; label: string }[] = [
  { answer: "accepted", label: "Yes" },
  { answer: "tentative", label: "Maybe" },
  { answer: "declined", label: "No" },
];

export const whenWords: Record<MeetingKind, string> = { one_time: "One time", recurring: "Repeats", instant: "Now" };
export const typeWords: Record<CallKind, string> = { video: "Video", audio: "Audio only" };

export function reminderWords(minutes: number): string {
  if (minutes < 0) return "No reminder";
  if (minutes === 0) return "When it starts";
  if (minutes === 60) return "1 hour before";
  if (minutes === 1440) return "1 day before";
  return `${minutes} minutes before`;
}

export const weekdayWords: Record<MeetingWeekday, string> = {
  MO: "Mon",
  TU: "Tue",
  WE: "Wed",
  TH: "Thu",
  FR: "Fri",
  SA: "Sat",
  SU: "Sun",
};

/** More people are invited than fit in. The seats count the organizer and guests too. */
export const seatWords = (seats: number) =>
  `This meeting has ${seats} ${seats === 1 ? "seat" : "seats"}, also for the host and guests. Some people may have to wait.`;

const units = { daily: "day", weekly: "week", monthly: "month" } as const;

/** One sentence for the repeat rule: "Every week on Mon and Thu, 12 times". */
export function repeatWords(rule: MeetingRecurrence | null): string {
  if (!rule) return "Does not repeat";
  const unit = units[rule.frequency];
  const every = rule.interval === 1 ? `Every ${unit}` : `Every ${rule.interval} ${unit}s`;
  const days = rule.frequency === "weekly" ? (rule.byDay ?? []).map((day) => weekdayWords[day]) : [];
  const last = days.pop();
  const on = last ? ` on ${days.length ? `${days.join(", ")} and ` : ""}${last}` : "";
  const end = rule.count
    ? rule.count === 1
      ? ", 1 time"
      : `, ${rule.count} times`
    : rule.until
      ? `, until ${formatWorkDate(rule.until)}`
      : "";
  return every + on + end;
}

/** People who wait, and the rules of the waiting room. */
export const lobbyWords = {
  waiting: "Waiting to join",
  inMeeting: "In the meeting",
  letIn: "Approve",
  refuse: "Reject",
  remove: "Remove",
  lock: "Lock meeting",
  unlock: "Unlock meeting",
  whoWaits: "Who has to wait",
  seats: "Seats",
} as const;
export const lobbyModeWords: Record<LobbyMode, string> = { guests: "Only guests", everyone: "Everyone" };

const refusals: Record<string, string> = {
  version_conflict: "This meeting was changed. Load it again, then try again.",
  meeting_superseded: "This series was changed from a later date on. Load it again to see the new one.",
  meeting_cancelled: "This meeting was cancelled.",
  meeting_started: "This meeting has started. It cannot be changed any more.",
  meeting_ended: "This meeting is over.",
  meeting_not_open: "You can join from 15 minutes before the start until the end.",
  meeting_full: "This meeting is full. You can join when the host makes room.",
  meeting_locked: "The host locked this meeting. Nobody new can join.",
  meeting_lobby_waiting: "The host will let you in.",
  meeting_removed: "The host removed you from this meeting.",
  lobby_request_limited: "Wait a moment, then ask again.",
  room_call_busy: "There is already a call in this chat. Join that call, or wait until it ends.",
  calls_unconfigured: "Calls do not work on this server yet.",
  participant_ineligible: "This person cannot join or host calls in this chat.",
  participant_not_present: "This person is not in the meeting.",
  host_present: "The host is still here. Ask the host to make you host.",
  cohost_present: "A co-host is here and can take over.",
  claimer_not_present: "Join the meeting first, then take over.",
};

/** One simple sentence for a refusal of the server (G-MEET-A02). */
export function meetingRefusalWords(code: string | undefined, fallback: string): string {
  return (refusals as Record<string, string | undefined>)[code ?? ""] ?? fallback;
}
