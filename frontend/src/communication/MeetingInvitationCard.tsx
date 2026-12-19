import { useEffect, useEffectEvent, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ApiError } from '../data/api';
import { canJoinNow, nextMeetingBoundary, occurrenceStatus, parseOccurrence, type MeetingOccurrence } from '../../../shared/communication/meetings';
import { communicationRequest } from './api';
import { MeetingJoinDialog } from './MeetingJoinDialog';
import { MeetingReminderDialog, viewerTimeZone } from './MeetingScheduler';
import { acquireRealtime } from './realtime';

export const meetingInvitationFormat = 'meeting-invitation';

export function MeetingInvitationCard({
  company,
  userId,
  conversationId,
  messageId,
}: {
  company: string;
  userId: string;
  conversationId: string;
  messageId: string;
}) {
  const path = `/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/meeting-invitation`;
  const [meeting, setMeeting] = useState<MeetingOccurrence | null>(null);
  const [problem, setProblem] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState<{ meeting: MeetingOccurrence; join: boolean } | null>(
    null,
  );
  const zone = viewerTimeZone('UTC');
  const status = meeting ? occurrenceStatus(meeting) : undefined;
  const cancelled = status === 'cancelled';
  const ended = status === 'ended';
  const label = meeting && meeting.canJoin !== false && canJoinNow(meeting) ? 'Join meeting' : 'View meeting';
  const sourceRoom = meeting?.conversationId;
  const refresh = useEffectEvent(() => setReload((version) => version + 1));

  useEffect(() => {
    const pending = new AbortController();
    communicationRequest<unknown>(company, path, { signal: pending.signal })
      .then((raw) => {
        if (pending.signal.aborted) return;
        const current = parseOccurrence(raw);
        if (!current) throw new Error('Invalid meeting invitation');
        setMeeting(current);
        setProblem('');
      })
      .catch((error) => {
        if (pending.signal.aborted) return;
        setProblem(invitationError(error));
        setMeeting(null);
      });
    return () => pending.abort();
  }, [company, path, reload]);

  useEffect(() => {
    if (!sourceRoom) return;
    const lease = acquireRealtime(company, userId);
    const stop = lease?.connection.subscribe(sourceRoom, (hint) => {
      if (
        hint.kind === 'refetch_required' ||
        (hint.kind === 'changed' && hint.eventKind === 'meeting_updated')
      )
        refresh();
    });
    return () => {
      stop?.();
      lease?.release();
    };
  }, [company, userId, sourceRoom]);

  useEffect(() => {
    if (!meeting || cancelled || ended) return;
    const boundary = nextMeetingBoundary(meeting);
    if (boundary == null) return;
    const timer = window.setTimeout(() => refresh(), Math.min(Math.max(1, boundary - Date.now() + 1), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [meeting, cancelled, ended]);
  useEffect(() => {
    const reloadDetails = () => refresh();
    window.addEventListener('focus', reloadDetails);
    document.addEventListener('visibilitychange', reloadDetails);
    return () => {
      window.removeEventListener('focus', reloadDetails);
      document.removeEventListener('visibilitychange', reloadDetails);
    };
  }, []);

  async function open() {
    setBusy(true);
    setProblem('');
    try {
      const current = parseOccurrence(await communicationRequest<unknown>(company, path));
      if (!current) throw new Error('Invalid meeting invitation');
      setMeeting(current);
      if (occurrenceStatus(current) === 'scheduled') {
        setOpening({ meeting: current, join: current.canJoin !== false && canJoinNow(current) });
      }
    } catch (error) {
      setProblem(invitationError(error));
      setMeeting(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="connect-meeting-invitation" role="group" aria-label="Meeting invitation">
      <div className="connect-meeting-invitation-label">
        <CalendarDays size={17} aria-hidden="true" />
        Meeting invitation
      </div>
      {meeting && (
        <>
          <strong>{meeting.title}</strong>
          <time dateTime={meeting.startAt}>
            {new Intl.DateTimeFormat(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone: zone,
            }).format(new Date(meeting.startAt))}
          </time>
          {cancelled && <span>Meeting cancelled</span>}
          {!cancelled && ended && <span>Meeting ended</span>}
        </>
      )}
      {problem && <span role="status">{problem}</span>}
      {problem && !meeting && problem !== unavailable && (
        <Button
          className="button button-secondary button-small"
          onClick={() => setReload((version) => version + 1)}
        >
          Retry
        </Button>
      )}
      {meeting && !cancelled && !ended && (
        <Button
          className="button button-secondary button-small"
          disabled={busy}
          onClick={() => void open()}
        >
          {label}
        </Button>
      )}
      {opening &&
        (opening.join ? (
          <MeetingJoinDialog
            company={company}
            userId={userId}
            meetingId={opening.meeting.meetingId}
            occurrenceId={opening.meeting.id}
            conversationId={opening.meeting.conversationId}
            title={opening.meeting.title || 'Meeting'}
            roomKind={opening.meeting.callKind}
            onClose={() => setOpening(null)}
          />
        ) : (
          <MeetingReminderDialog
            company={company}
            userId={userId}
            meetingId={opening.meeting.meetingId}
            occurrenceId={opening.meeting.id}
            zone={zone}
            onClose={() => setOpening(null)}
          />
        ))}
    </div>
  );
}

const unavailable = 'This invitation is no longer available.';

function invitationError(error: unknown) {
  return error instanceof ApiError && error.status === 404
    ? unavailable
    : 'Meeting details could not be loaded.';
}
