import { useEffect, useEffectEvent } from "react";
import { isCallEventKind } from "../../../../../shared/communication/events";
import { acquireRealtime } from "../../../realtime";

/**
 * Reads at the start, when the server says that a call of this chat changed, and slowly while it is in view. The caller
 * drops answers of an earlier sign-in or chat.
 */
export function useStageReads(company: string, conversation: string, active: boolean, every: number, read: () => Promise<void>) {
  const readEvent = useEffectEvent(read);
  useEffect(() => {
    if (!active || !company || !conversation) return;
    void Promise.resolve().then(() => readEvent());
    const lease = acquireRealtime(company);
    const stop = lease?.connection.onHint((hint) => {
      if (
        hint.kind === "refetch_required" ||
        (isCallEventKind(hint.eventKind ?? "") && (!hint.conversationId || hint.conversationId === conversation))
      )
        void readEvent();
    });
    const timer = setInterval(() => void readEvent(), every);
    return () => {
      clearInterval(timer);
      stop?.();
      lease?.release();
    };
  }, [active, company, conversation, every]);
}
