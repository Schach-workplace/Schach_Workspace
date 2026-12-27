// T039 on mobile: one occurrence's moderation state, kept current (poll and
// the realtime moderation frame), and its actions. Shared by the agenda sheet
// and the in-call bar.
import { useCallback, useEffect, useRef, useState } from "react";
import { client, NativeApiError } from "./client";
import { acquireRealtime } from "./realtime";
import { isRefused, notAvailableText } from "./features/shell/accessRule";
import {
  moderationErrorText,
  moderationNoticeText,
  moderationRefreshMs,
  moderationPaths,
  moderationRequest,
  parseModerationState,
  type ModerationAction,
  type ModerationState,
} from "../../shared/communication/meetingModeration";

function errorText(e: unknown, fallback: string) {
  if (e instanceof NativeApiError) return moderationErrorText(e.code, e.message || fallback);
  return (e as Error)?.message || fallback;
}

export function useMeetingModeration(company: string, meetingId: string, occurrenceId: string) {
  const [state, setState] = useState<ModerationState | null>(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [told, setTold] = useState("");
  const path = moderationPaths.state(company, meetingId, occurrenceId);
  const scope = useRef(path);
  const sequence = useRef(0);
  const actionPending = useRef(false);

  const load = useCallback(async () => {
    if (!company || !meetingId || !occurrenceId || actionPending.current) return;
    const current = ++sequence.current;
    try {
      const next = parseModerationState(await client.request<unknown>(path));
      if (scope.current !== path || current !== sequence.current) return;
      setState(next);
    } catch (e) {
      if (scope.current !== path || current !== sequence.current) return;
      setState(null);
      setNotice(isRefused(e) ? notAvailableText : errorText(e, "The meeting controls could not be loaded. Retry."));
    }
  }, [path, company, meetingId, occurrenceId]);
  useEffect(() => {
    if (!company || !meetingId || !occurrenceId) return;
    scope.current = path;
    void load();
    return () => { ++sequence.current; if (scope.current === path) scope.current = ""; };
  }, [load, company, meetingId, occurrenceId, path]);
  const refreshMs = moderationRefreshMs(state);
  useEffect(() => {
    if (!company || !meetingId || !occurrenceId) return;
    const timer = setInterval(() => void load(), refreshMs);
    return () => clearInterval(timer);
  }, [load, refreshMs, company, meetingId, occurrenceId]);
  useEffect(() => {
    if (!company || !meetingId || !occurrenceId) return;
    const lease = acquireRealtime(company);
    const stop = lease?.connection.onModeration((m) => {
      if (m.meetingId !== meetingId || m.occurrenceId !== occurrenceId) return;
      setTold(moderationNoticeText(m.action));
      void load();
    });
    return () => {
      stop?.();
      lease?.release();
    };
  }, [company, meetingId, occurrenceId, load]);

  /** Runs one action; true when the server accepted it. */
  async function run(key: string, action: ModerationAction, options: Parameters<typeof moderationRequest>[1] = {}) {
    if (actionPending.current) return false;
    actionPending.current = true;
    ++sequence.current;
    setBusy(key);
    setNotice("");
    try {
      const next = parseModerationState(await client.request<unknown>(path, "POST", moderationRequest(action, options)));
      if (scope.current !== path) return false;
      if (next) setState(next);
      return true;
    } catch (e) {
      setNotice(errorText(e, "The change could not be saved. Retry."));
      actionPending.current = false;
      void load();
      return false;
    } finally {
      actionPending.current = false;
      setBusy("");
    }
  }
  return { state, busy, notice, told, run };
}
