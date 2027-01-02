// The minutes of one meeting, as the server tells them: in the meeting, on the page of the meeting and on its result.
// The state never holds the text itself; the recap and transcript routes have it.
import { useCallback, useEffect, useRef, useState } from "react";
import { isCallEventKind } from "../../../../../shared/communication/events";
import { minutesPollMs, parseMinutes, type MeetingMinutes } from "../../../../../shared/communication/meetingMinutes";
import { client } from "../../../client";
import { nativeMinutesApi } from "../../../meetingMinutesClient";
import { acquireRealtime, type RealtimeLease } from "../../../realtime";
import { callErrorText } from "../../calls/start/callErrors";
import { isRefused, notAvailableText } from "../../shell/accessRule";
import { useWorkspace } from "../../shell/WorkspaceProvider";

export type MinutesAction = "stop" | "start" | "retry";

export interface MinutesOptions {
  /** The meeting, when it may be over: its call can run for the next meeting now. Not needed in the meeting itself. */
  occurrenceId?: string;
  /** The meeting runs: the host can start the minutes again on another device, and everybody must see that. */
  live?: boolean;
  /** The chat of the meeting, to hear only its events. */
  conversationId?: string;
}

const LISTENING_MS = minutesPollMs({ state: "listening" });

const wordsOf = (error: unknown) =>
  (error as { status?: unknown } | null)?.status === 403
    ? "Only the host can change the minutes."
    : isRefused(error)
      ? notAvailableText
      : callErrorText(error);

/**
 * Reads while `enabled` and the app is in front, and again when the app comes back. A network error keeps the last
 * answer. An older server has no such route (404): that is "unavailable", and no screen shows anything.
 */
export function useMeetingMinutes(
  companyId: string,
  callId: string,
  enabled: boolean,
  { occurrenceId = "", live = false, conversationId }: MinutesOptions = {},
) {
  const { foreground } = useWorkspace();
  const key = enabled && companyId && callId ? `${companyId}|${callId}|${occurrenceId}` : "";
  // turn: one more after each answer, so that the next wait begins only then
  const [read, setRead] = useState<{ key: string; minutes: MeetingMinutes | null; turn: number }>({ key: "", minutes: null, turn: 0 });
  const minutes = key && read.key === key ? read.minutes : null;
  const [busy, setBusy] = useState<MinutesAction | "">("");
  const [problem, setProblem] = useState("");
  const sequence = useRef(0);
  const acting = useRef(false);

  const refresh = useCallback(async () => {
    if (!key) return;
    const mine = ++sequence.current;
    const { generation } = client;
    let next: MeetingMinutes | null = null;
    try {
      next = await nativeMinutesApi(companyId).get(callId, occurrenceId);
    } catch (error) {
      if (isRefused(error)) next = parseMinutes(null);
    }
    if (mine !== sequence.current || generation !== client.generation) return;
    setRead((old) => ({ key, minutes: next ?? (old.key === key ? old.minutes : null), turn: old.turn + 1 }));
  }, [key, companyId, callId, occurrenceId]);

  const active = !!key && foreground;
  useEffect(() => {
    if (!active) return;
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) void refresh();
    });
    return () => {
      waits = false;
      sequence.current++;
    };
  }, [active, refresh]);

  // No answer yet: the first try failed, and it is tried again
  const pollMs = minutes ? minutesPollMs(minutes) : LISTENING_MS;
  const waitMs = pollMs || (live && minutes?.state !== "unavailable" ? LISTENING_MS : 0);
  const { turn } = read;
  useEffect(() => {
    if (!active || !turn || !waitMs) return;
    const timer = setTimeout(() => void refresh(), waitMs);
    return () => clearTimeout(timer);
  }, [active, turn, waitMs, refresh]);

  const listens = active && live;
  useEffect(() => {
    if (!listens) return;
    let lease: RealtimeLease | null = null;
    try {
      lease = acquireRealtime(companyId);
    } catch {
      lease = null;
    }
    const stop = lease?.connection.onHint((hint) => {
      const ours = !conversationId || !hint.conversationId || hint.conversationId === conversationId;
      if (hint.kind === "refetch_required" || (ours && isCallEventKind(hint.eventKind))) void refresh();
    });
    return () => {
      stop?.();
      lease?.release();
    };
  }, [listens, companyId, conversationId, refresh]);

  /** Host only. @returns true when it worked; otherwise `problem` has the words. */
  async function act(action: MinutesAction): Promise<boolean> {
    if (acting.current || !key) return false;
    acting.current = true;
    setBusy(action);
    setProblem("");
    try {
      const next = await nativeMinutesApi(companyId)[action](callId, occurrenceId);
      sequence.current++; // a read on its way can still have the state from before
      setRead((old) => ({ key, minutes: next, turn: old.turn + 1 }));
      return true;
    } catch (error) {
      setProblem(wordsOf(error));
      void refresh();
      return false;
    } finally {
      acting.current = false;
      setBusy("");
    }
  }

  return {
    /** null until the server answered. */
    minutes,
    busy,
    problem,
    clearProblem: () => setProblem(""),
    refresh,
    stop: () => act("stop"),
    start: () => act("start"),
    retry: () => act("retry"),
  };
}
export type MinutesTools = ReturnType<typeof useMeetingMinutes>;

// Once for each person and meeting. The page of the meeting can close, and a move to a small group makes it anew.
const told = new Set<string>();
const KEEP = 50;

/** "This meeting is being written down", until the person has read it. Also for people who join later. */
export function useMinutesNotice(personAndMeeting: string, minutes: MeetingMinutes | null) {
  const [, setTold] = useState("");
  return {
    notice: minutes?.state === "listening" && !told.has(personAndMeeting) ? minutes : null,
    noticeRead: () => {
      told.add(personAndMeeting);
      if (told.size > KEEP) told.delete(told.values().next().value as string);
      setTold(personAndMeeting);
    },
  };
}
export type RoomMinutes = MinutesTools & ReturnType<typeof useMinutesNotice>;
