// M9-T15 (G-MEET-C29, G-MEET-C30): what the pages say about a recap, and what is still missing in a draft.
import {
  MAX_RECAP_RECIPIENTS,
  RECAP_STATE_LABEL,
  citedSegments,
  recapReason,
  type Recap,
  type RecapAction,
  type RecapReview,
  type RecapSources,
} from "../../../../../shared/communication/meetingRecap";
import type { NoticeKind } from "../../../ui/Notice";
import { wallTimeIn, type MeetingOccurrence } from "../../../../../shared/communication/meetings";
import { dayWords, lengthWords, momentWords } from "../meetingTimes";

/** A next step while a person checks it. The shared model has no reviewer, department and priority. */
export interface StepEdit extends RecapAction {
  reviewerId: string;
  departmentId: string;
  priority: string;
}
export interface RecapEdit extends RecapReview {
  actions: StepEdit[];
}

/** The most that the server takes. */
export const MAX_STEPS = 40;

/** null: the page shows the recap and needs no words about its state. */
export function recapNotice(recap: Pick<Recap, "state" | "reason">): { kind: NoticeKind; text: string } | null {
  switch (recap.state) {
    case "generating":
      return { kind: "grey", text: "The AI is writing the draft. You can close this page and come back." };
    case "failed":
      return { kind: "red", text: recapReason(recap.reason, "The draft did not work. Try again.") };
    case "draft":
      return { kind: "grey", text: "This is a draft from the AI. Only you can see it. Check it, then approve it." };
    case "stale":
      return { kind: "red", text: recapReason(recap.reason, "This recap is out of date. Write a new one.") };
    case "discarded":
      return { kind: "grey", text: recapReason(recap.reason, "This recap was taken back.") };
    case "approved":
      return null;
  }
}

/** Why there is no recap to read. */
export function noRecapText(sources: RecapSources): string {
  if (!sources.available) return recapReason(sources.reason, "Recaps are not available on this server.");
  if (!sources.transcripts.length) return "There is no recap. Captions were off in this meeting.";
  if (!sources.transcripts.some(({ complete }) => complete))
    return "There is no recap yet. The transcript of this meeting is not finished.";
  return "Nobody has shared a recap of this meeting with you yet.";
}

export const canWriteRecap = (sources: RecapSources | null): boolean =>
  !!sources?.available && sources.canCreate && sources.complete && sources.segments.some(({ selectable }) => selectable);

/** "You, today, 3:30 pm" */
export function recapSecond(recap: Recap, name: (id: string) => string, zone: string, now: number): string {
  const at = Date.parse(recap.createdAt);
  return [recap.mine ? "You" : name(recap.createdBy), Number.isFinite(at) ? momentWords(at, zone, now) : ""]
    .filter(Boolean)
    .join(", ");
}
export const recapTitle = (recap: Recap) => RECAP_STATE_LABEL[recap.state];

/** "Aditi Rao, by Thu 24 Dec" */
export function stepSecond(step: Pick<RecapAction, "ownerId" | "dueDate">, name: (id: string) => string, today: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(step.dueDate)) return name(step.ownerId);
  const day = dayWords(step.dueDate, today).replace(/^T(oday|omorrow)$/, (word) => word.toLowerCase());
  return `${name(step.ownerId)}, by ${day}`;
}

/** "Said by Aditi Rao": the computer names nobody for a step, but who spoke is certain. */
export function saidBy(step: Pick<RecapAction, "segmentIds">, sources: Recap["sources"]): string {
  const people = [...new Set(citedSegments(step.segmentIds, sources).map(({ speakerName }) => speakerName).filter(Boolean))];
  return people.length ? `Said by ${people.join(" and ")}` : "";
}

/** "Ended, 32 minutes, group of 4". Nothing while the meeting is not over. */
export function endedWords(
  o: Pick<MeetingOccurrence, "startAt" | "endAt" | "endedAt">,
  people: number,
  now: number,
): string | undefined {
  const end = Date.parse(o.endedAt ?? o.endAt);
  if (!Number.isFinite(end) || end > now) return undefined;
  const minutes = Math.round((end - Date.parse(o.startAt)) / 60_000);
  return [
    "Ended",
    minutes > 0 ? lengthWords(minutes) : "",
    people > 2 ? `group of ${people}` : people === 2 ? "2 people" : "",
  ]
    .filter(Boolean)
    .join(", ");
}

export const todayIn = (zone: string, now: number) => wallTimeIn(now, zone).slice(0, 10);

/** One thing that stops the approval. `at` is the field: "points", "title:0", "who:0", "readers". */
export interface RecapMissing {
  at: string;
  text: string;
}
export function recapMissing(edit: RecapEdit): RecapMissing[] {
  return [
    ...(edit.summary.some(({ text }) => text.trim()) ? [] : [{ at: "points", text: "Keep at least one point." }]),
    ...edit.actions.flatMap((step, i) => [
      ...(step.title.trim() ? [] : [{ at: `title:${i}`, text: `Give step ${i + 1} a title.` }]),
      ...(step.ownerId ? [] : [{ at: `who:${i}`, text: `Choose who does step ${i + 1}.` }]),
    ]),
    ...(edit.recipientIds.length > MAX_RECAP_RECIPIENTS
      ? [{ at: "readers", text: `Choose at most ${MAX_RECAP_RECIPIENTS} people.` }]
      : []),
  ];
}
