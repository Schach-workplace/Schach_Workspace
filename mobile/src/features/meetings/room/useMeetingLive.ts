// M9-T10.1 and .3: the raised hands of a running meeting, and whether something new was written in its chat.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  meetingLiveErrorText,
  meetingLivePaths,
  parseMeetingLiveView,
  type MeetingHand,
} from "../../../../../shared/communication/meetingLive";
import { client, NativeApiError } from "../../../client";
import { acquireRealtime } from "../../../realtime";
import { useMeetingPoll } from "../../../useMeetingPoll";

/** Live signals are the fast way. */
export const LIVE_REFRESH_MS = 5000;

const describe = (error: unknown) =>
  meetingLiveErrorText(error instanceof NativeApiError ? error.code : undefined, "The hands could not be loaded.");

/** The caller gives it a key of company, meeting and date (see useMeetingPoll). */
export function useMeetingLive({ company, meetingId, occurrenceId }: {
  company: string;
  meetingId: string;
  occurrenceId: string;
}) {
  // Lines before this one are known. null: nothing was read yet, and what is old is not new
  const cursor = useRef<number | null>(null);
  const [news, setNews] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const read = useCallback(async () => {
    const before = cursor.current;
    const view = parseMeetingLiveView(
      await client.request<unknown>(meetingLivePaths.live(company, meetingId, occurrenceId, before ?? 0)),
    );
    if (!view || view.occurrenceId !== occurrenceId) throw Error("The meeting could not be read.");
    cursor.current = Math.max(before ?? 0, view.chatCursor);
    if (before !== null && view.chat.some((line) => !line.mine && line.seq > before)) setNews(true);
    return { hands: view.hands, canHost: view.canHost };
  }, [company, meetingId, occurrenceId]);
  const { data, refresh } = useMeetingPoll(read, LIVE_REFRESH_MS, describe);

  useEffect(() => {
    const lease = acquireRealtime(company);
    const stop = lease?.connection.onMeetingLive((frame) => {
      if (frame.occurrenceId === occurrenceId && (frame.event === "hands" || frame.event === "chat")) void refresh();
    });
    return () => {
      stop?.();
      lease?.release();
    };
  }, [company, occurrenceId, refresh]);

  return {
    hands: data?.hands ?? [],
    /** This person may lower the hands of others. */
    canLower: !!data?.canHost,
    news,
    seen: () => setNews(false),
    busy,
    problem,
    /** One hand, or all of them. The server decides, and the list is read again in every case. */
    lower: async (hand: MeetingHand | "all") => {
      if (busy) return;
      setBusy(true);
      setProblem("");
      const body = hand === "all" ? { all: true } : hand.mine ? {} : { participantKey: hand.participantKey };
      try {
        await client.request(meetingLivePaths.lower(company, meetingId, occurrenceId), "POST", body);
      } catch (e) {
        setProblem(
          meetingLiveErrorText(e instanceof NativeApiError ? e.code : undefined, "The hand was not lowered. Try again."),
        );
      } finally {
        setBusy(false);
        void refresh();
      }
    },
  };
}
