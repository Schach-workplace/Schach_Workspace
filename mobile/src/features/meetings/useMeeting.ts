// M9-T03.1: one date of a meeting: read again every 30 seconds, when the server says that it changed, and at
// the moment when it can be joined or ends.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  canJoinNow,
  meetingPaths,
  nextMeetingBoundary,
  occurrenceStatus,
  parseMeeting,
  type Meeting,
} from "../../../../shared/communication/meetings";
import { client } from "../../client";
import { acquireRealtime } from "../../realtime";
import { isRefused } from "../shell/accessRule";
import { readProblemOf, type MeetingProblem } from "./meetingProblem";
import { deviceTimeZone } from "./useMeetingCalendar";

const REFRESH_MS = 30_000;
const LONGEST_TIMER_MS = 2_147_483_647;

export interface MeetingOptions {
  company: string;
  meetingId: string;
  occurrenceId: string;
  fallbackZone: string;
  /** false: the app is in the background and needs no live updates. */
  foreground?: boolean;
  now?: () => number;
}

export function useMeeting({
  company,
  meetingId,
  occurrenceId,
  fallbackZone,
  foreground,
  now = () => Date.now(),
}: MeetingOptions) {
  const zone = deviceTimeZone(fallbackZone);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [stale, setStale] = useState(false);
  const [refused, setRefused] = useState(false);
  const [problem, setProblem] = useState<MeetingProblem | null>(null);
  const [clock, setClock] = useState(0);
  const generation = useRef({ id: 0 });

  const load = useCallback(async () => {
    const current = ++generation.current.id;
    setProblem(null);
    try {
      const next = parseMeeting(
        await client.request<unknown>(
          // With the date, the server also sends what everybody answered for it
          `${meetingPaths.one(company, meetingId)}?${new URLSearchParams({ timeZone: zone, ...(occurrenceId ? { occurrenceId } : {}) })}`,
        ),
      );
      if (current !== generation.current.id) return;
      if (!next) throw new Error("This meeting is no longer available.");
      setMeeting(next);
      setStale(false);
      setRefused(false);
    } catch (e) {
      if (current !== generation.current.id) return;
      setProblem(readProblemOf(e, "This meeting is no longer available."));
      setStale(true);
      setRefused(isRefused(e));
      if (isRefused(e)) setMeeting(null);
    }
  }, [company, meetingId, occurrenceId, zone]);

  useEffect(() => {
    const cycle = generation.current;
    let open = true;
    void Promise.resolve().then(() => {
      if (open) void load();
    });
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      open = false;
      cycle.id++;
      clearInterval(timer);
    };
  }, [load]);

  const conversationId = meeting?.conversationId;
  useEffect(() => {
    if (!conversationId || foreground === false) return;
    const lease = acquireRealtime(company);
    const stop = lease?.connection.subscribe(conversationId, (hint) => {
      if (hint.kind === "refetch_required" || (hint.kind === "changed" && hint.eventKind === "meeting_updated"))
        void load();
    });
    return () => {
      stop?.();
      lease?.release();
    };
  }, [company, conversationId, foreground, load]);

  const occurrence = meeting?.occurrences.find((o) => o.id === occurrenceId);
  const time = now();
  const status = occurrence && occurrenceStatus({ ...occurrence, meetingState: meeting?.state }, time);
  const cancelled = !occurrence || status === "cancelled";
  const ended = status === "ended";
  const boundary = occurrence && nextMeetingBoundary(occurrence, time);
  useEffect(() => {
    if (boundary == null) return;
    const timer = setTimeout(
      () => {
        setClock((n) => n + 1);
        void load();
      },
      Math.min(Math.max(1, boundary - time + 1), LONGEST_TIMER_MS),
    );
    return () => clearTimeout(timer);
  }, [boundary, clock, load, time]);

  return {
    zone,
    /** Stays after a failed read (see `stale`) and goes when the server refuses it. */
    meeting,
    occurrence,
    /** The last read failed: what is here may be old. */
    stale,
    /** The meeting is gone for this person: every open sheet about it must close. */
    refused,
    problem,
    /** Also true when this date is not in the meeting any more, because it was moved. */
    cancelled,
    ended,
    /** From 15 minutes before the start until the end. The right to join is `meeting.canJoin`. */
    open: !!occurrence && !cancelled && !ended && canJoinNow(occurrence, time),
    load,
  };
}
