// M8-T14: what recordings and transcripts have in common. Nothing of both is ever stored on the phone; the server
// checks the right on every read.
import { useEffect, useEffectEvent } from "react";
import { isCallEventKind } from "../../../../../shared/communication/events";
import { recordingDaysLeft } from "../../../../../shared/communication/callRecording";
import { acquireRealtime } from "../../../realtime";
import { icons } from "../../../ui/icons";
import type { ScreenStateProps } from "../../../ui/ScreenState";
import { momentWords } from "../../meetings/meetingTimes";

const statusOf = (error: unknown) => (error as { status?: unknown } | null)?.status;
/** This person may not read it (any more): nothing that was read before may stay on the screen. */
export const accessEnded = (error: unknown) => [401, 403, 404].some((status) => status === statusOf(error));

/** Why the last read did not work. */
export interface Problem {
  /** No answer came at all. */
  offline: boolean;
  words: string;
}
export const problemOf = (error: unknown): Problem => ({
  offline: statusOf(error) === 0,
  words: (error instanceof Error && error.message.trim()) || "Try again in a moment.",
});

/** The state for a list that has nothing to show. what: "Recordings" */
export const failedState = (what: string, { offline, words }: Problem, retry: () => void): ScreenStateProps => ({
  icon: offline ? icons.offline : icons.failed,
  title: offline ? `${what} need internet` : `${what} did not load`,
  detail: offline ? "Connect to the internet, then try again." : words,
  action: { label: "Try again", icon: icons.retry, onPress: retry },
});

/** Runs `changed` when a call of this chat changes. null: of every chat of the company. */
export function useCallHints(company: string, conversationId: string | null, changed: () => void) {
  const tell = useEffectEvent(changed);
  useEffect(() => {
    if (!company) return;
    const lease = acquireRealtime(company);
    const stop = lease?.connection.onHint((hint) => {
      const ours = conversationId === null || hint.conversationId === conversationId;
      if (hint.kind === "refetch_required" || (ours && isCallEventKind(hint.eventKind))) tell();
    });
    return () => {
      stop?.();
      lease?.release();
    };
  }, [company, conversationId]);
}

/** "Today, 4:30 pm" on the clock of the phone. "" when it is not known. */
export function whenWords(at: string, now: number): string {
  const time = Date.parse(at);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return Number.isFinite(time) ? momentWords(time, zone, now) : "";
}

/** "Deleted in 12 days". "" when no end is set. */
export function deletedIn(expiresAt: string | null | undefined, now: number): string {
  const days = recordingDaysLeft({ expiresAt }, now);
  if (days === null) return "";
  return days === 0 ? "Deleted today" : `Deleted in ${days} ${days === 1 ? "day" : "days"}`;
}
