// The guest asked to join, or was let in and the call does not run yet.
import type { RefObject } from 'react';
import { Hourglass, MessageSquare, RefreshCw, Video } from 'lucide-react';
import { guestDisplayLabel } from '../../../shared/communication/meetingGuests';
import { GUEST_ANSWERS, firstName, guestMeetingTime } from './GuestAnswers';
import { GuestScreen, type GuestScreenAction } from './GuestAnswer';
import type { GuestSessionState } from './GuestSession';

/** The red sign. It stays as long as the recording runs. */
export function GuestRecordingSign({ state, room, short }: { state: string; room: boolean; short?: boolean }) {
  return (
    <div role="status" className="guest-recording">
      <span className="guest-recording-dot" aria-hidden="true" />
      <strong>{state === 'stopping' ? 'Recording is stopping' : 'Recording'}</strong>
      {!short && <span>{recordingText(room)}</span>}
    </div>
  );
}

export const recordingText = (room: boolean) => (room ? 'The main meeting room is being recorded.' : 'This meeting is being recorded.');

const mediaText = ({ audio, video }: { audio: boolean; video: boolean }) =>
  audio && video
    ? 'You will join with your microphone and camera on.'
    : audio
      ? 'You will join with your microphone on and your camera off.'
      : video
        ? 'You will join with your camera on and your microphone off.'
        : 'You will join with your microphone and camera off.';

function admittedPage(guest: GuestSessionState): { title: string; text: string } {
  if (guest.joinFailed) return { title: 'You are not connected', text: 'You keep your place in the meeting.' };
  if (guest.wait === 'network') return { title: 'No connection', text: 'Check your internet. This page goes on by itself.' };
  if (guest.wait === 'ready') return { title: 'The host is getting ready for you', text: 'This page tries again by itself. Keep it open.' };
  if (!guest.session?.meeting.callActive || guest.wait === 'host')
    return { title: 'You are in. Waiting for the host to start', text: 'The meeting opens here by itself. Keep this page open.' };
  return { title: 'Joining the meeting…', text: 'One moment.' };
}

export function GuestWaiting({
  guest,
  moreOpen,
  moreButton,
  onMore,
}: {
  guest: GuestSessionState;
  moreOpen: boolean;
  moreButton: RefObject<HTMLButtonElement | null>;
  onMore: () => void;
}) {
  const { session, busy, error } = guest;
  if (!session) return null;
  const { meeting, breakout, reminder } = session;
  const name = session.guest.displayName;
  const host = firstName(meeting.organizerName) || 'the host';
  const waiting = session.guest.state === 'waiting';
  const leave = (label: string): GuestScreenAction => ({ label, onClick: () => void guest.leave(), busy });
  const recording = meeting.recording && <GuestRecordingSign state={meeting.recording} room={breakout?.place === 'room'} />;
  const offline = guest.offline && guest.wait !== 'network' && (
    <p role="status" className="guest-small">No connection. You keep your place, and this page goes on by itself.</p>
  );

  if (waiting && guest.silent) {
    const page = GUEST_ANSWERS.noAnswer;
    // Only a server that can remind the host sends how often it may.
    const canRemind = !!reminder && reminder.left > 0;
    return (
      <GuestScreen
        icon={page.icon}
        title={page.title}
        text={canRemind ? 'The host may be busy. You can ask again.' : page.text}
        error={error}
        actions={[
          ...(canRemind && page.action ? [{ label: page.action, icon: RefreshCw, main: true, busy, onClick: () => void guest.remind() }] : []),
          leave('Stop waiting'),
        ]}
      >
        {offline}
        {recording}
      </GuestScreen>
    );
  }

  const view = waiting
    ? {
        title: `Waiting for ${host} to let you in`,
        text: `${guest.reminded ? 'We told the host again.' : `The host can see that ${name} is asking.`} Keep this page open.`,
      }
    : admittedPage(guest);
  const when = guestMeetingTime(meeting);
  return (
    <GuestScreen
      waiting
      icon={waiting ? Hourglass : Video}
      title={view.title}
      text={view.text}
      error={error}
      actions={
        waiting
          ? [leave('Stop waiting')]
          : [
              ...(guest.joinFailed && meeting.callActive ? [{ label: 'Try again', icon: RefreshCw, main: true, busy, onClick: () => void guest.join() }] : []),
              { label: 'Meeting chat', icon: MessageSquare, onClick: onMore, expanded: moreOpen, buttonRef: moreButton },
              leave('Leave'),
            ]
      }
    >
      {offline}
      {/* The first page shows the meeting. After a reload, or on an older server, it is told here. */}
      {!guest.preview && (
        <dl className="guest-details" aria-label="Meeting details">
          <div><dt>Meeting</dt><dd>{meeting.title}</dd></div>
          {when && <div><dt>Time</dt><dd>{when}</dd></div>}
          {meeting.organizerName && <div><dt>Host</dt><dd>{meeting.organizerName}</dd></div>}
          {meeting.companyName && <div><dt>Company</dt><dd>{meeting.companyName}</dd></div>}
        </dl>
      )}
      <p className="guest-small">Others see you as <strong>{guestDisplayLabel(name)}</strong>. {mediaText(guest.choice)}</p>
      {recording}
    </GuestScreen>
  );
}
