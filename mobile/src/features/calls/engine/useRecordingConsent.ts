// M8-T01.4: the question of a recording before joining, without its sheet. This file is also loaded in
// builds without calling, so it must never import LiveKit.
import { useCallback, useEffect, useRef, useState } from "react";
import type { CallRecordingStatus, CallRecordingView } from "../../../../../shared/communication/callRecording";
import type { RecordingConsentAnswer, RecordingConsentAsk } from "../../../callRecordingClient";

/**
 * `ask` waits for the person's answer while `view` is there to be shown.
 * Leaving the screen dismisses the question without a decision, and so does
 * a second question.
 */
export function useRecordingConsent() {
  const pending = useRef<((answer: RecordingConsentAnswer) => void) | null>(null);
  const [view, setView] = useState<CallRecordingView | null>(null);
  const ask: RecordingConsentAsk = useCallback(
    (status: CallRecordingStatus) =>
      new Promise<RecordingConsentAnswer>((resolve) => {
        pending.current?.("dismissed");
        pending.current = resolve;
        setView(status.recording);
      }),
    [],
  );
  const answer = useCallback((value: RecordingConsentAnswer) => {
    const resolve = pending.current;
    pending.current = null;
    setView(null);
    resolve?.(value);
  }, []);
  useEffect(
    () => () => {
      const resolve = pending.current;
      pending.current = null;
      resolve?.("dismissed");
    },
    [],
  );
  return { view, ask, answer, dismiss: () => answer("dismissed") };
}
