// The minutes of a meeting on the website: the sign and the notice in the meeting, stop and start for the host, the
// state after the meeting, and the switch of one meeting. The words are shared with the app
// (shared/communication/meetingMinutes).
import { useEffect, useId, useRef } from 'react';
import { FileText, NotebookText, RefreshCw, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Modal } from '../components/UI';
import {
  MINUTES_NOTICE_TITLE,
  MINUTES_RETRY_LABEL,
  minutesCanRetry,
  minutesLine,
  minutesNote,
  minutesNotice,
  minutesTitle,
  type MeetingMinutes,
} from '../../../shared/communication/meetingMinutes';
import { useMeetingMinutes, type MinutesTools } from './useMeetingMinutes';
import './MeetingMinutes.css';

/** "Minutes on", beside the sign of a recording. It is there as long as the meeting is written down. */
export function MinutesSign({ minutes }: { minutes: Pick<MeetingMinutes, 'state' | 'reason'> }) {
  const title = minutesTitle(minutes);
  const line = minutesLine(minutes);
  return (
    <div role="status" aria-label={`${title}. ${line}`} className="connect-recording-banner">
      <NotebookText size={16} aria-hidden="true" />
      <strong>{title}</strong>
      <span>{line}</span>
    </div>
  );
}

/**
 * Everybody is told once that the meeting is written down. Nobody is asked (owner, 1 January 2027): there is no "No".
 * It lies over nothing, like the question of a recording.
 */
export function MinutesNotice({ minutes, onOk, onLeave }: {
  minutes: Pick<MeetingMinutes, 'retentionDays'>;
  onOk: () => void;
  onLeave: () => void;
}) {
  const id = useId();
  const box = useRef<HTMLElement>(null);
  const before = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const focused = document.activeElement;
    before.current = focused instanceof HTMLElement && focused !== document.body ? focused : null;
    // Somebody who is writing goes on writing. The screen reader says the notice anyway.
    if (!before.current?.matches('input, textarea, select, [contenteditable="true"]')) box.current?.focus({ preventScroll: true });
  }, []);
  const close = (next: () => void) => {
    // The focus goes back first: what opens now remembers it
    if (before.current?.isConnected) before.current.focus({ preventScroll: true });
    next();
  };
  return (
    <div className="connect-call-recording">
      <section
        ref={box}
        role="alertdialog"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-lines`}
        tabIndex={-1}
        className="connect-recording-consent"
        onKeyDown={(event) => {
          if (event.key === 'Escape') close(onOk);
        }}
      >
        <h3 id={`${id}-title`}>{MINUTES_NOTICE_TITLE}</h3>
        <ul id={`${id}-lines`} className="connect-recording-terms">
          {minutesNotice(minutes).map((line) => <li key={line}>{line}</li>)}
        </ul>
        {/* Both look the same: leaving is as good an answer as staying */}
        <div className="connect-recording-actions">
          <Button className="button button-secondary" onClick={() => close(onLeave)}>Leave</Button>
          <Button className="button button-secondary" onClick={() => close(onOk)}>OK</Button>
        </div>
      </section>
    </div>
  );
}

/** What the host can do now. "": nothing, also for everybody else and when the company has minutes off. */
export function minutesChange({ state, reason, canControl }: Pick<MeetingMinutes, 'state' | 'reason' | 'canControl'>): 'stop' | 'start' | '' {
  if (!canControl || state === 'unavailable' || (state === 'off' && reason === 'company_switch')) return '';
  return state === 'listening' ? 'stop' : 'start';
}

/** Beside recording and captions: everybody reads the state, the host can stop and start. */
export function MinutesActions({ tools, onStop }: { tools: MinutesTools; onStop: () => void }) {
  const { minutes, busy, problem } = tools;
  if (!minutes || minutes.state === 'unavailable') return null;
  const change = minutesChange(minutes);
  return (
    <>
      {change && (
        <Button
          className="button button-secondary button-small"
          disabled={!!busy}
          onClick={() => {
            tools.clearProblem();
            if (change === 'stop') onStop(); // opens the question
            else void tools.start();
          }}
        >
          {change === 'stop' ? <Square size={14} aria-hidden="true" /> : <NotebookText size={14} aria-hidden="true" />}
          {change === 'stop' ? 'Stop minutes' : busy === 'start' ? 'Starting…' : 'Start minutes'}
        </Button>
      )}
      <p className="connect-hint">{[minutesLine(minutes), minutesNote(minutes)].filter(Boolean).join(' ')}</p>
      {!!problem && <p role="alert" className="connect-error">{problem}</p>}
    </>
  );
}

/** Stopping asks first, because what is said after that is not in the minutes. */
export function StopMinutes({ busy, problem, onStop, onClose }: {
  busy: boolean;
  problem: string;
  onStop: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open
      layer={120}
      title="Stop the minutes?"
      description="What people say from now on is not written down. You can start again."
      onClose={onClose}
      className="meeting-exit-dialog"
    >
      {!!problem && <p role="alert" className="connect-error">{problem}</p>}
      <div className="meeting-exit-actions">
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button variant="destructive" disabled={busy} onClick={onStop}>{busy ? 'Stopping…' : 'Stop minutes'}</Button>
      </div>
    </Modal>
  );
}

function Retry({ tools: { busy, retry } }: { tools: Pick<MinutesTools, 'busy' | 'retry'> }) {
  return (
    <Button type="button" size="workspace" className="button button-secondary" disabled={!!busy}
      aria-label={busy ? undefined : `${MINUTES_RETRY_LABEL}. Write the minutes`} onClick={() => void retry()}>
      <RefreshCw aria-hidden="true" /> {busy ? 'Trying…' : MINUTES_RETRY_LABEL}
    </Button>
  );
}

const TO_READ: readonly string[] = ['listening', 'writing', 'ready', 'failed'];

/**
 * The result of one call of a meeting that is over, in the details of the meeting. Without minutes on this server it
 * is only the button of the recap, as before.
 */
export function MinutesOfCall({ company, call, occurrenceId, part, disabled, onOpen }: {
  company: string;
  call: string;
  /** The meeting: its call can have been used by the next one too. */
  occurrenceId: string;
  /** The number of this part when the meeting had several. */
  part?: number;
  disabled: boolean;
  onOpen: () => void;
}) {
  const tools = useMeetingMinutes(company, call, true, { occurrenceId });
  const { minutes, problem } = tools;
  const named = (words: string) => (part ? `${words}, part ${part}` : words);
  const open = (words: 'See minutes' | 'Meeting recap') => (
    <Button type="button" size="workspace" className="button button-secondary" disabled={disabled} onClick={onOpen}>
      {words === 'See minutes' ? <NotebookText aria-hidden="true" /> : <FileText aria-hidden="true" />} {named(words)}
    </Button>
  );
  if (!minutes || minutes.state === 'unavailable') return open('Meeting recap');
  return (
    <div className="meeting-minutes-result" role="group" aria-label={named('Minutes of the meeting')}>
      <p role="status">
        <strong>{named(minutesTitle(minutes))}</strong> {minutesLine(minutes)}
      </p>
      {!!problem && <p role="alert">{problem}</p>}
      {minutesCanRetry(minutes) && <Retry tools={tools} />}
      {/* Nobody spoke: there is nothing to read */}
      {minutes.state !== 'none' && open(TO_READ.includes(minutes.state) ? 'See minutes' : 'Meeting recap')}
    </div>
  );
}

/**
 * What the result of a meeting says about its minutes: still being written, not written, none, off. With minutes to
 * read it says who wrote them and what is missing.
 */
export function MinutesStatus({ minutes, tools }: { minutes: MeetingMinutes; tools: Pick<MinutesTools, 'busy' | 'problem' | 'retry'> }) {
  const words = (minutes.state === 'ready'
    ? [minutes.reason === 'too_long' && minutesLine(minutes), minutesNote(minutes)]
    : [minutesLine(minutes), minutesNote(minutes)]
  ).filter(Boolean).join(' ');
  return (
    <>
      {/* Always there, so that a screen reader says the change */}
      <p role="status" className={words ? 'meeting-recap-notice' : 'sr-only'}>
        {!!words && <NotebookText aria-hidden="true" />}<span>{words}</span>
      </p>
      {minutes.state === 'failed' && !!tools.problem && <p role="alert">{tools.problem}</p>}
      {minutesCanRetry(minutes) && <div><Retry tools={tools} /></div>}
    </>
  );
}

/**
 * The switch of one meeting. The form cannot know the switch of the company: only its admins may read that. So the
 * words say that both count.
 */
export function TakeMinutes({ value, disabled, onChange }: { value: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  const id = useId();
  return (
    <Field orientation="horizontal">
      <Checkbox id={id} disabled={disabled} checked={value} onCheckedChange={(on) => onChange(on === true)} aria-describedby={`${id}-hint`} />
      <FieldContent>
        <FieldLabel htmlFor={id}>Take minutes</FieldLabel>
        <FieldDescription id={`${id}-hint`}>
          {value
            ? 'What people say is written down, when your company has minutes on. Everybody who takes part gets them.'
            : 'This meeting is not written down.'}
        </FieldDescription>
      </FieldContent>
    </Field>
  );
}
