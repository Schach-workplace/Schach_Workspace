// T044: the recording banner, host controls and consent sheet of the call
// screen. Every decision is the server's; this only renders its view.
import { Button } from '@/components/ui/button';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Circle, Square } from 'lucide-react';
import {
  RECORDING_KEPT_TEXT,
  RECORDING_AUDIENCE_TEXT,
  RECORDING_WITHDRAW_TEXT,
  recordingActive,
  recordingBanner,
  recordingCanWithdraw,
  recordingNeedsConsent,
  recordingPollMs,
  type CallRecordingView,
} from '../../../shared/communication/callRecording';
import { useBriefly } from './CallOverlay';
import { recordingErrorText, type RecordingApi, type RecordingDecision } from './callRecordingClient';

/** Recording support of a call screen (absent: the screen is as before). */
export interface CallRecordingSupport {
  api: RecordingApi;
  /** Bumped on call events (including call_recording_changed): refetch. */
  revision?: number;
}

/** The pending or running recording of one call, kept fresh from the server. */
export function useCallRecording(callId: string, support: CallRecordingSupport | undefined, seed?: CallRecordingView | null) {
  const api = support?.api;
  const [recording, setRecording] = useState<CallRecordingView | null>(seed ?? null);
  const [canRecord, setCanRecord] = useState(false);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const sequence = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const load = useCallback(async () => {
    if (!api) return;
    const current = ++sequence.current;
    try {
      const status = await api.status(callId);
      if (!alive.current || current !== sequence.current) return;
      setRecording(status.recording);
      setCanRecord(status.canRecord);
      setAvailable(status.available);
    } catch {
      // A server without recording (or a transient failure) keeps the last
      // view; the join token remains the server-side gate.
    }
  }, [api, callId]);
  useEffect(() => {
    void load();
  }, [load, support?.revision]);
  // Hints only make this faster: the status is re-read on a timer whatever
  // the socket says, so a missed hint never leaves a stale banner.
  const pollMs = recordingPollMs(recording);
  useEffect(() => {
    const timer = setInterval(() => void load(), pollMs);
    return () => clearInterval(timer);
  }, [load, pollMs]);
  const act = async (action: () => Promise<CallRecordingView | null>) => {
    if (!api || busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await action();
      // A newer read may still be in flight; this answer is the latest known.
      sequence.current++;
      if (alive.current && next) setRecording(next);
    } catch (e) {
      if (alive.current) setError(recordingErrorText(e));
    } finally {
      if (alive.current) setBusy(false);
      await load();
    }
  };
  return {
    recording,
    canRecord,
    available,
    busy,
    error,
    supported: !!api,
    start: () => act(() => api!.start(callId)),
    stop: (view: CallRecordingView) => act(() => api!.stop(callId, view.id)),
    decide: (view: CallRecordingView, decision: RecordingDecision) =>
      act(() => api!.consent(callId, view.id, decision)),
  };
}

export type CallRecordingState = ReturnType<typeof useCallRecording>;

/** Title of the consent sheet for this recording. */
export const consentTitle = (view: CallRecordingView) =>
  view.state === 'consent_pending' ? 'Someone wants to record this call' : 'This call is being recorded';

/** The explanation and the two explicit answers of the consent sheet. */
export function RecordingConsentContent({
  joining = false,
  busy = false,
  descriptionId,
  onDecide,
}: {
  joining?: boolean;
  busy?: boolean;
  descriptionId?: string;
  onDecide: (decision: RecordingDecision) => void;
}) {
  return (
    <>
      <ul id={descriptionId} className="connect-recording-terms">
        <li>Nothing is recorded until everyone in the call consents.</li>
        <li>Declining while the recording waits for consent cancels the recording for everyone.</li>
        <li>You can withdraw later. {RECORDING_WITHDRAW_TEXT}</li>
        <li>
          {RECORDING_AUDIENCE_TEXT} {RECORDING_KEPT_TEXT}
        </li>
        {joining && <li>If you decline, you cannot join this call while it is recorded.</li>}
      </ul>
      <div className="connect-recording-actions">
        <Button
          className="button button-secondary"
          disabled={busy}
          onClick={() => onDecide('declined')}
        >
          Decline
        </Button>
        <Button className="button button-primary" disabled={busy} onClick={() => onDecide('granted')}>
          Consent to recording
        </Button>
      </div>
    </>
  );
}

/**
 * The prominent banner (always visible while the server reports a recording),
 * the in-call consent sheet and the withdraw action.
 */
export function CallRecordingBanner({ state, floating, beside }: {
  state: CallRecordingState;
  floating?: boolean;
  /** The sign of the minutes: in the same line, so a second sign takes no more room. */
  beside?: ReactNode;
}) {
  const titleId = useId();
  const termsId = useId();
  const { recording } = state;
  const banner = recordingBanner(recording);
  const needsConsent = recordingNeedsConsent(recording);
  const canWithdraw = state.supported && recordingCanWithdraw(recording);
  // Over the video the sentence leaves after a moment; CallMarks stays (T044).
  const brief = useBriefly(banner ? `${banner.title} ${banner.detail}` : '');
  const shown = banner && (!floating || brief || banner.tone !== 'live' || canWithdraw) ? banner : null;
  if (!shown && !needsConsent && !beside) return null;
  const sign = shown && (
    <div
      role="status"
      aria-label={`${shown.title}. ${shown.detail}`}
      className={`connect-recording-banner connect-recording-${shown.tone}`}
    >
      {shown.tone === 'live' && <span className="connect-recording-dot" aria-hidden="true" />}
      <strong>{shown.title}</strong>
      <span>{shown.detail}</span>
      {canWithdraw && (
        <Button
          className="button button-secondary button-small"
          disabled={state.busy}
          onClick={() => void state.decide(recording!, 'declined')}
        >
          Withdraw consent
        </Button>
      )}
    </div>
  );
  return (
    <div className="connect-call-recording">
      {beside ? <div className="connect-call-signs">{sign}{beside}</div> : sign}
      {needsConsent && state.supported && (
        <section
          role="alertdialog"
          aria-labelledby={titleId}
          aria-describedby={termsId}
          className="connect-recording-consent"
        >
          <h3 id={titleId}>{consentTitle(recording!)}</h3>
          <RecordingConsentContent
            busy={state.busy}
            descriptionId={termsId}
            onDecide={(decision) => void state.decide(recording!, decision)}
          />
        </section>
      )}
    </div>
  );
}

/** Host and admin controls and the "Recording off" note in the call footer. */
export function CallRecordingActions({ state }: { state: CallRecordingState }) {
  const { recording } = state;
  const active = recordingActive(recording);
  return (
    <>
      {!recordingBanner(recording) && <span>Recording off</span>}
      {state.supported && !active && state.canRecord && state.available && (
        <Button
          className="button button-secondary button-small"
          disabled={state.busy}
          onClick={() => void state.start()}
        >
          <Circle size={14} aria-hidden="true" />
          Record call
        </Button>
      )}
      {state.supported && active && recording.canStop && (
        <Button
          className="button button-secondary button-small connect-danger"
          disabled={state.busy}
          onClick={() => void state.stop(recording)}
        >
          <Square size={14} aria-hidden="true" />
          Stop recording
        </Button>
      )}
      {!!state.error && (
        <p role="alert" className="connect-error">
          {state.error}
        </p>
      )}
    </>
  );
}
