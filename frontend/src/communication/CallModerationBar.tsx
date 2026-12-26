// T039: a muted or stopped person's own state during the call, with the one
// way out the server allows (they lift it themselves). Rendered inside the
// LiveKitRoom: after "Unmute me" the microphone goes back on as soon as the
// call provider allows it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocalParticipant, useLocalParticipantPermissions } from '@livekit/components-react';
import { Button } from '@/components/ui/button';
import { useMeetingModeration } from './useMeetingModeration';
import { mayPublishNow, ownRestrictions, type OwnRestrictions, type RestoreAction } from '../../../shared/communication/callPermissions';

// A click on "Unmute me" counts for this long: the microphone never comes on
// later, when the person no longer expects it.
const RESTORE_MS = 30_000;

/** Turns the person's own microphone or camera on once they may publish it. */
export function useRestoreMedia() {
  const permissions = useLocalParticipantPermissions();
  const { localParticipant } = useLocalParticipant();
  const wanted = useRef(new Map<RestoreAction, number>());
  const apply = useCallback(() => {
    for (const [action, until] of [...wanted.current]) {
      if (Date.now() > until) {
        wanted.current.delete(action);
        continue;
      }
      if (!mayPublishNow(permissions, action === 'unmute_self' ? 'microphone' : 'camera')) continue;
      wanted.current.delete(action);
      const on = action === 'unmute_self' ? localParticipant.setMicrophoneEnabled(true) : localParticipant.setCameraEnabled(true);
      // The call controls show the device's state and its own errors.
      void Promise.resolve(on).catch(() => undefined);
    }
  }, [permissions, localParticipant]);
  useEffect(apply, [apply]);
  return useCallback(
    (action: RestoreAction) => {
      wanted.current.set(action, Date.now() + RESTORE_MS);
      apply();
    },
    [apply],
  );
}

/** The notices and buttons, for any source of the person's own state. */
export function OwnMediaNotices({
  me,
  busy,
  error = '',
  restore,
}: {
  me: OwnRestrictions | null | undefined;
  busy: boolean;
  error?: string;
  /** Asks the server; resolves true when the restriction is lifted. */
  restore: (action: RestoreAction) => Promise<boolean>;
}) {
  const publish = useRestoreMedia();
  const items = ownRestrictions(me);
  if (items.length === 0 && !error) return null;
  return (
    <div className="call-moderation" role="group" aria-label="Your microphone and video">
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      {items.map((item) => (
        <p key={item.key} className="guest-meeting-moderation" role="status">
          {item.text}{' '}
          {item.action && (
            <Button
              className="button button-primary"
              disabled={busy}
              onClick={() => void restore(item.action!).then((lifted) => lifted && publish(item.action!))}
            >
              {item.label}
            </Button>
          )}
        </p>
      ))}
    </div>
  );
}

/** A host asks this person to present. Nothing is shown to others before the browser has asked what to share. */
function PresentRequest({ onAnswer }: { onAnswer: () => void }) {
  const { localParticipant, isScreenShareEnabled } = useLocalParticipant();
  const [error, setError] = useState('');
  useEffect(() => {
    if (isScreenShareEnabled) onAnswer();
  }, [isScreenShareEnabled, onAnswer]);
  async function present() {
    setError('');
    try {
      await localParticipant.setScreenShareEnabled(true);
      onAnswer();
    } catch {
      setError('Your screen is not shared. Choose a screen or a window to present.');
    }
  }
  return (
    <div className="call-moderation" role="alert">
      <p className="guest-meeting-moderation">
        A host asks you to present.{' '}
        <Button className="button button-primary" onClick={() => void present()}>
          Present
        </Button>{' '}
        <Button className="button button-secondary" onClick={onAnswer}>
          Not now
        </Button>
      </p>
      {error && <p className="connect-error">{error}</p>}
    </div>
  );
}

/** For members: put inside the LiveKitRoom of a meeting call. */
export function CallModerationBar({
  company,
  meetingId,
  occurrenceId,
  userId,
  onEndPermission,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  userId: string;
  onEndPermission?: (allowed: boolean) => void;
}) {
  const { state, busy, notice, run, shareAsked, answerShare } = useMeetingModeration(company, meetingId, occurrenceId, userId);
  const canEnd = state?.me.canEndForAll === true;
  useEffect(() => {
    onEndPermission?.(canEnd);
  }, [canEnd, onEndPermission]);
  return (
    <>
      <OwnMediaNotices me={state?.me} busy={!!busy} error={notice} restore={(action) => run(action, action)} />
      {shareAsked && <PresentRequest onAnswer={answerShare} />}
    </>
  );
}
