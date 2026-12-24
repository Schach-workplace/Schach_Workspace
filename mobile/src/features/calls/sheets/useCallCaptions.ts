// M8-T11.1: the live captions of one call, and how this person sees them. Moved out of CallCaptions.tsx.
import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  CaptionFeed,
  captionDisplay,
  captionErrorText,
  captionsActive,
  type CaptionDecision,
  type CaptionStatus,
} from "../../../../../shared/communication/callCaptions";
import { isCallEventKind } from "../../../../../shared/communication/events";
import { loadCaptionDisplay, nativeCaptionApi } from "../../../callCaptionsClient";
import { acquireRealtime, type RealtimeLease } from "../../../realtime";

export function useCaptionDisplay() {
  useEffect(() => void loadCaptionDisplay(), []);
  return useSyncExternalStore(captionDisplay.subscribe, captionDisplay.get, captionDisplay.get);
}

/** The captions of one call, kept live from the server. */
export function useCallCaptions(company: string, callId: string, conversationId: string | undefined) {
  const api = useMemo(() => nativeCaptionApi(company), [company]);
  const [status, setStatus] = useState<CaptionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const feed = useRef<CaptionFeed | undefined>(undefined);
  useEffect(() => {
    if (!company || !callId) return;
    const current = new CaptionFeed((after) => api.status(callId, after));
    feed.current = current;
    const off = current.subscribe(setStatus);
    void current.refresh();
    let lease: RealtimeLease | null = null;
    try {
      lease = acquireRealtime(company);
    } catch {
      lease = null;
    }
    const offCaption = lease?.connection.onCaption?.((caption) => {
      if (caption.callId === callId) current.hint(caption.sequence);
    });
    const offHint = lease?.connection.onHint((hint) => {
      const ours = !conversationId || !hint.conversationId || hint.conversationId === conversationId;
      if (hint.kind === "refetch_required" || (ours && isCallEventKind(hint.eventKind))) void current.refresh();
    });
    return () => {
      feed.current = undefined;
      off();
      offCaption?.();
      offHint?.();
      lease?.release();
      current.close();
      setStatus(null);
      setError("");
    };
  }, [api, company, callId, conversationId]);
  const act = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    const current = feed.current;
    try {
      await action();
      return true;
    } catch (e) {
      if (current && current === feed.current) setError(captionErrorText(e));
      return false;
    } finally {
      await current?.refresh();
      setBusy(false);
    }
  }, []);
  const session = captionsActive(status?.session) ? status!.session : null;
  return {
    status,
    session,
    busy,
    error,
    start: (language: string) => act(() => api.start(callId, Crypto.randomUUID(), language)),
    stop: () => act(() => api.stop(callId, session!.id)),
    decide: (decision: CaptionDecision) => act(() => api.decide(callId, session!.id, decision)),
  };
}
export type CallCaptions = ReturnType<typeof useCallCaptions>;
