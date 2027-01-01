// The first page of a meeting link: what meeting it is, who asks to join, and
// whether the microphone and camera are on when the host lets the guest in.
import { useEffect, useRef, useState } from 'react';
import { Hand, Mic, MicOff, NotebookText, ShieldCheck, Video, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { MAX_GUEST_COMPANY, MAX_GUEST_DISPLAY_NAME } from '../../../shared/communication/meetingGuests';
import { MINUTES_NOTICE_TITLE, minutesNotice } from '../../../shared/communication/meetingMinutes';
import { errorName, firstName, guestDeviceProblem, guestMeetingTime, type GuestDevice } from './GuestAnswers';
import type { GuestSessionState } from './GuestSession';

/** Asks the browser once, and gives the device back at once. "" when it works. */
async function tryDevice(device: GuestDevice): Promise<string> {
  const media = navigator.mediaDevices;
  if (!media?.getUserMedia) return guestDeviceProblem('NotSupportedError', device);
  try {
    const stream = await media.getUserMedia(device === 'microphone' ? { audio: true } : { video: true });
    stream.getTracks().forEach((track) => track.stop());
    return '';
  } catch (e) {
    return guestDeviceProblem(errorName(e), device);
  }
}

export function GuestJoin({ guest }: { guest: GuestSessionState }) {
  const { preview, problems, choice, busy, error } = guest;
  const [asking, setAsking] = useState<GuestDevice | ''>('');
  const [deviceProblem, setDeviceProblem] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const companyInput = useRef<HTMLInputElement>(null);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  useEffect(() => {
    if (problems.name) nameInput.current?.focus();
    else if (problems.company) companyInput.current?.focus();
  }, [problems]);

  async function toggle(device: GuestDevice) {
    if (asking) return;
    const key = device === 'microphone' ? 'audio' : 'video';
    setDeviceProblem('');
    if (choice[key]) return guest.remember({ ...choice, [key]: false });
    setAsking(device);
    const problem = await tryDevice(device);
    if (gone.current) return;
    setAsking('');
    setDeviceProblem(problem);
    if (!problem) guest.remember({ ...choice, [key]: true });
  }

  const meeting = preview?.meeting;
  const when = meeting && guestMeetingTime(meeting);
  const host = firstName(meeting?.organizerName ?? '');
  return (
    <FieldGroup
      as="form"
      noValidate
      className="guest-meeting-join"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void guest.redeem();
      }}
    >
      <div className="guest-join-body">
        <div className="guest-join-heading">
          <span>{meeting ? `${meeting.companyName || 'You are invited'}${meeting.companyName ? ' invites you' : ''} to` : 'Welcome'}</span>
          <h1 id="guest-meeting-title" tabIndex={-1}>{meeting?.title ?? 'You are invited to a meeting'}</h1>
          {meeting && <p>{[when, meeting.organizerName && `Host: ${meeting.organizerName}`].filter(Boolean).join('. ')}</p>}
        </div>
        <Field data-invalid={!!problems.name || undefined}>
          <FieldLabel htmlFor="guest-name">Your name</FieldLabel>
          <Input
            ref={nameInput}
            id="guest-name"
            value={guest.name}
            maxLength={MAX_GUEST_DISPLAY_NAME}
            autoComplete="name"
            placeholder="Enter your name"
            aria-required="true"
            aria-invalid={!!problems.name || undefined}
            aria-describedby={problems.name ? 'guest-name-problem' : undefined}
            onChange={(event) => guest.setName(event.target.value)}
          />
          {problems.name && <FieldError id="guest-name-problem">{problems.name}</FieldError>}
        </Field>
        {/* An older server has no place for the company. */}
        {preview && (
          <Field data-invalid={!!problems.company || undefined}>
            <FieldLabel htmlFor="guest-company">Your company</FieldLabel>
            <Input
              ref={companyInput}
              id="guest-company"
              value={guest.company}
              maxLength={MAX_GUEST_COMPANY}
              autoComplete="organization"
              placeholder="Optional"
              aria-invalid={!!problems.company || undefined}
              aria-describedby={problems.company ? 'guest-company-problem' : undefined}
              onChange={(event) => guest.setCompany(event.target.value)}
            />
            {problems.company && <FieldError id="guest-company-problem">{problems.company}</FieldError>}
          </Field>
        )}
        <div className="guest-media-choice" role="group" aria-label="Microphone and video when you join">
          <Button type="button" className="guest-button guest-toggle" data-on={choice.audio} aria-busy={asking === 'microphone' || undefined} aria-label={choice.audio ? 'Mic on. Turn it off' : 'Mic off. Turn it on'} onClick={() => void toggle('microphone')}>
            {choice.audio ? <Mic aria-hidden="true" /> : <MicOff aria-hidden="true" />}
            <span>{choice.audio ? 'Mic on' : 'Mic off'}</span>
          </Button>
          <Button type="button" className="guest-button guest-toggle" data-on={choice.video} aria-busy={asking === 'camera' || undefined} aria-label={choice.video ? 'Video on. Turn it off' : 'Video off. Turn it on'} onClick={() => void toggle('camera')}>
            {choice.video ? <Video aria-hidden="true" /> : <VideoOff aria-hidden="true" />}
            <span>{choice.video ? 'Video on' : 'Video off'}</span>
          </Button>
        </div>
        {deviceProblem && <p role="alert" className="guest-alert">{deviceProblem}</p>}
        {preview?.seatsFull && <p role="status">All seats are taken. You can ask to join and wait for a seat to open.</p>}
        <p className="guest-join-note">
          <ShieldCheck aria-hidden="true" />
          <span>The host sees your name and lets you in. You do not need an account or an app.</span>
        </p>
        {preview?.minutes && (
          <p className="guest-join-note">
            <NotebookText aria-hidden="true" />
            {/* The server does not tell a guest after how many days the text is deleted */}
            <span>{MINUTES_NOTICE_TITLE}. {minutesNotice({ retentionDays: 0 }, true).join(' ')}</span>
          </p>
        )}
        {error && <p role="alert" className="guest-alert">{error}</p>}
      </div>
      <div className="guest-strip">
        <span>{host ? `${host} will let you in` : 'The host will let you in'}</span>
        <Button type="submit" className="guest-button guest-button-main" aria-busy={busy || undefined}>
          <Hand aria-hidden="true" />
          <span>{busy ? 'Asking…' : 'Ask to join'}</span>
        </Button>
      </div>
    </FieldGroup>
  );
}
