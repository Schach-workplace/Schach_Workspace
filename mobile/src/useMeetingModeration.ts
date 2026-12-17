// T039 on mobile: one occurrence's moderation state, kept current (poll and
// the realtime moderation frame), and its actions. Shared by the agenda sheet
// and the in-call bar.
import { useCallback, useEffect, useState } from "react";
import { client, NativeApiError } from "./client";
import { acquireRealtime } from "./realtime";
import {
  moderationErrorText,
  moderationNoticeText,
  moderationPaths,
  moderationRequest,
  parseModerationState,
  type ModerationAction,
  type ModerationState,
} from "../../shared/communication/meetingModeration";

const REFRESH_MS = 5000;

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

  const load = useCallback(async () => {
    try {
      setState(parseModerationState(await client.request<unknown>(path)));
    } catch (e) {
      setNotice(errorText(e, "The meeting controls could not be loaded. Retry."));
    }
  }, [path]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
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
    setBusy(key);
    setNotice("");
    try {
      const next = parseModerationState(await client.request<unknown>(path, "POST", moderationRequest(action, options)));
      if (next) setState(next);
      return true;
    } catch (e) {
      setNotice(errorText(e, "The change could not be saved. Retry."));
      void load();
      return false;
    } finally {
      setBusy("");
    }
  }
  return { state, busy, notice, told, run };
}
