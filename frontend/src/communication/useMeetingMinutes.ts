// The minutes of one meeting, as the server tells them: in the meeting, in the details of the meeting and in its
// result. The state never holds the text itself; the recap and transcript routes have it. The same rules as in the
// app (mobile/src/features/meetings/minutes/useMeetingMinutes).
import { useCallback, useEffect, useRef, useState } from 'react';
import { isCallEventKind } from '../../../shared/communication/events';
import { minutesPollMs, parseMinutes, type MeetingMinutes } from '../../../shared/communication/meetingMinutes';
import { webMinutesApi } from './meetingMinutesClient';
import { acquireRealtime } from './realtime';

export type MinutesAction = 'stop' | 'start' | 'retry';

export interface MinutesOptions {
  /** The meeting, when it may be over: its call can run for the next meeting now. Not needed in the meeting itself. */
  occurrenceId?: string;
  /** The meeting runs: the host can start the minutes again on another device, and everybody must see that. */
  live?: boolean;
  /** With `live`: whose connection tells about changes, and the chat whose events count. */
  userId?: string;
  conversationId?: string;
}

const LISTENING_MS = minutesPollMs({ state: 'listening' });

const statusOf = (error: unknown) => (error as { status?: unknown } | null)?.status;
const isRefused = (error: unknown) => statusOf(error) === 403 || statusOf(error) === 404;
const wordsOf = (error: unknown) =>
  statusOf(error) === 403
    ? 'Only the host can change the minutes.'
    : statusOf(error) === 404
      ? 'This is not available any more.'
      : (error instanceof Error && error.message) || 'This did not work. Try again.';

/** Whether the person looks at this tab. */
function useTabVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const change = () => setVisible(document.visibilityState !== 'hidden');
    change();
    document.addEventListener('visibilitychange', change);
    window.addEventListener('pageshow', change);
    return () => {
      document.removeEventListener('visibilitychange', change);
      window.removeEventListener('pageshow', change);
    };
  }, []);
  return visible;
}

/**
 * Reads while `enabled` and the tab is in front, and again when the person comes back. A network error keeps the last
 * answer. An older server has no such route (404): that is "unavailable", and nothing is shown anywhere.
 */
export function useMeetingMinutes(
  company: string,
  callId: string,
  enabled: boolean,
  { occurrenceId = '', live = false, userId, conversationId }: MinutesOptions = {},
) {
  const visible = useTabVisible();
  const key = enabled && company && callId ? `${company}|${callId}|${occurrenceId}` : '';
  // turn: one more after each answer, so that the next wait begins only then
  const [read, setRead] = useState<{ key: string; minutes: MeetingMinutes | null; turn: number }>({ key: '', minutes: null, turn: 0 });
  const minutes = key && read.key === key ? read.minutes : null;
  const [busy, setBusy] = useState<MinutesAction | ''>('');
  const [problem, setProblem] = useState('');
  const sequence = useRef(0);
  const acting = useRef(false);

  const refresh = useCallback(async () => {
    if (!key) return;
    const mine = ++sequence.current;
    let next: MeetingMinutes | null = null;
    try {
      next = await webMinutesApi(company).get(callId, occurrenceId);
    } catch (error) {
      if (isRefused(error)) next = parseMinutes(null);
    }
    if (mine !== sequence.current) return;
    setRead((old) => ({ key, minutes: next ?? (old.key === key ? old.minutes : null), turn: old.turn + 1 }));
  }, [key, company, callId, occurrenceId]);

  const active = !!key && visible;
  useEffect(() => {
    if (!active) return;
    void refresh();
    return () => void sequence.current++;
  }, [active, refresh]);

  // No answer yet: the first try failed, and it is tried again
  const pollMs = minutes ? minutesPollMs(minutes) : LISTENING_MS;
  const waitMs = pollMs || (live && minutes?.state !== 'unavailable' ? LISTENING_MS : 0);
  const { turn } = read;
  useEffect(() => {
    if (!active || !turn || !waitMs) return;
    const timer = setTimeout(() => void refresh(), waitMs);
    return () => clearTimeout(timer);
  }, [active, turn, waitMs, refresh]);

  const listens = active && live;
  useEffect(() => {
    if (!listens || !userId) return;
    const lease = acquireRealtime(company, userId);
    const stop = lease?.connection.onHint((hint) => {
      const ours = !conversationId || !hint.conversationId || hint.conversationId === conversationId;
      if (hint.kind === 'refetch_required' || (ours && isCallEventKind(hint.eventKind))) void refresh();
    });
    return () => {
      stop?.();
      lease?.release();
    };
  }, [listens, company, userId, conversationId, refresh]);

  /** Host only. @returns true when it worked; otherwise `problem` has the words. */
  async function act(action: MinutesAction): Promise<boolean> {
    if (acting.current || !key) return false;
    acting.current = true;
    setBusy(action);
    setProblem('');
    try {
      const next = await webMinutesApi(company)[action](callId, occurrenceId);
      sequence.current++; // a read on its way can still have the state from before
      setRead((old) => ({ key, minutes: next, turn: old.turn + 1 }));
      return true;
    } catch (error) {
      setProblem(wordsOf(error));
      void refresh();
      return false;
    } finally {
      acting.current = false;
      setBusy('');
    }
  }

  return {
    /** null until the server answered. */
    minutes,
    busy,
    problem,
    clearProblem: () => setProblem(''),
    refresh,
    stop: () => act('stop'),
    start: () => act('start'),
    retry: () => act('retry'),
  };
}
export type MinutesTools = ReturnType<typeof useMeetingMinutes>;

// Once for each person and meeting. The screen of the meeting closes and opens again, also for a breakout room.
const told = new Set<string>();
const KEEP = 50;

/** "This meeting is being written down", until the person has read it. Also for people who join later. */
export function useMinutesNotice(personAndMeeting: string, minutes: MeetingMinutes | null) {
  const [, setTold] = useState('');
  return {
    notice: minutes?.state === 'listening' && !told.has(personAndMeeting) ? minutes : null,
    noticeRead: () => {
      told.add(personAndMeeting);
      if (told.size > KEEP) told.delete(told.values().next().value as string);
      setTold(personAndMeeting);
    },
  };
}
