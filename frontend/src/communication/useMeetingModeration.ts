// T039 on web: one occurrence's moderation state, kept current (poll and the
// realtime moderation frame), and its actions. Shared by the agenda panel and
// the in-call bar.
import { useCallback, useEffect, useState } from 'react';
import { ApiError, request } from '../data/api';
import { acquireRealtime } from './realtime';
import {
  moderationErrorText,
  moderationNoticeText,
  moderationRefreshMs,
  moderationPaths,
  moderationRequest,
  parseModerationState,
  type ModerationAction,
  type ModerationState,
} from '../../../shared/communication/meetingModeration';

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? moderationErrorText(e.code, e.message) : fallback;
}

export function useMeetingModeration(company: string, meetingId: string, occurrenceId: string, userId: string) {
  const [state, setState] = useState<ModerationState | null>(null);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [told, setTold] = useState('');
  const [shareAsked, setShareAsked] = useState(false); // a host asks this person to present
  const path = moderationPaths.state(company, meetingId, occurrenceId);

  const load = useCallback(async () => {
    try {
      setState(parseModerationState(await request(path)));
    } catch (e) {
      setNotice(errorText(e, 'The meeting controls could not be loaded. Retry.'));
    }
  }, [path]);
  useEffect(() => void load(), [load]);
  const refreshMs = moderationRefreshMs(state);
  useEffect(() => {
    const timer = window.setInterval(() => void load(), refreshMs);
    return () => window.clearInterval(timer);
  }, [load, refreshMs]);
  // A moderation frame about this occurrence: say what happened, re-read.
  useEffect(() => {
    const lease = acquireRealtime(company, userId);
    if (!lease) return;
    const stop = lease.connection.onModeration((m) => {
      if (m.meetingId !== meetingId || m.occurrenceId !== occurrenceId) return;
      setTold(moderationNoticeText(m.action));
      if (m.action === 'share_requested') setShareAsked(true);
      void load();
    });
    return () => {
      stop();
      lease.release();
    };
  }, [company, userId, meetingId, occurrenceId, load]);

  const answerShare = useCallback(() => setShareAsked(false), []);

  /** Runs one action; true when the server accepted it. */
  async function run(key: string, action: ModerationAction, options: Parameters<typeof moderationRequest>[1] = {}) {
    setBusy(key);
    setNotice('');
    try {
      const next = parseModerationState(await request(path, { method: 'POST', body: moderationRequest(action, options) }));
      if (next) setState(next);
      return true;
    } catch (e) {
      setNotice(errorText(e, 'The change could not be saved. Retry.'));
      void load();
      return false;
    } finally {
      setBusy('');
    }
  }
  return { state, busy, notice, told, run, shareAsked, answerShare };
}
