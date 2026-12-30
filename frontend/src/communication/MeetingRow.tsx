import { webEnv } from '@/webEnv';
// One date of a meeting: what a person needs at once stands in the row, everything else in its details. The same order and
// words as in the app (features/meetings/list/MeetingRow and MeetingDetailScreen).
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import {
  CalendarPlus, ChevronDown, Ellipsis, FileText, Link2, MessageSquare, Pencil, Phone, Repeat, UserPlus, Users, Video,
} from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { initials } from '../components/UI';
import { request } from '../data/api';
import { answerWords, meetingFacts, type ListMeeting } from '../../../shared/communication/meetingList';
import {
  canRespondToOccurrence,
  meetingPaths,
  occurrenceStatus,
  organizerTimeLabel,
  parseMeeting,
  reminderLabel,
  type Meeting,
  type MeetingResponse,
} from '../../../shared/communication/meetings';
import { timeZoneLabel, whenLabel } from './meetingForm';
import './MeetingRow.css';

export type MeetingRowAction =
  | 'join' | 'link' | 'chat' | 'lobby' | 'guests' | 'controls' | 'recordings'
  | 'edit' | 'move' | 'invite' | 'roster' | 'transfer' | 'takeover' | 'cancelDate' | 'cancelSeries' | 'seriesRsvp';

const ANSWERS: { answer: MeetingResponse; label: string }[] = [
  { answer: 'accepted', label: 'Yes' },
  { answer: 'tentative', label: 'Maybe' },
  { answer: 'declined', label: 'No' },
];

export interface MeetingRowProps {
  company: string;
  userId: string;
  meeting: ListMeeting;
  zone: string;
  now: number;
  /** The title above the rows says the day already. */
  near: boolean;
  names: (id: string) => string;
  busy: boolean;
  headingId: string;
  headingLevel: 'h3' | 'h4';
  onAction: (action: MeetingRowAction) => void;
  onAnswer: (answer: MeetingResponse) => void;
  onRecap: (callId: string) => void;
}

function Answers({ label, value, busy, title, onAnswer }: {
  label: string; value?: MeetingResponse; busy: boolean; title: string; onAnswer: (answer: MeetingResponse) => void;
}) {
  return (
    <div className="meeting-answers" role="group" aria-label={`${label} ${title}`}>
      <span>{label}</span>
      {ANSWERS.map(({ answer, label: word }) => (
        <Button key={answer} type="button" size="workspace" className="button button-secondary" disabled={busy} aria-pressed={value === answer} onClick={() => onAnswer(answer)}>
          {word}
        </Button>
      ))}
    </div>
  );
}

export function MeetingRow({ company, userId, meeting: o, zone, now, near, names, busy, headingId, headingLevel: Heading, onAction, onAnswer, onRecap }: MeetingRowProps) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const status = occurrenceStatus(o, now);
  const { title, second, join, asks } = meetingFacts(o, near, { zone, now, me: userId, personName: names, chatOf: () => undefined });
  const live = status === 'scheduled' && !!o.callId;
  const joinable = join && status === 'scheduled' && o.canJoin !== false;
  const manages = status === 'scheduled' && !!o.canManage;
  const starts = !!o.canManage && !o.callId;
  const Icon = o.recurring ? Repeat : o.callKind === 'audio' ? Phone : Users;
  return (
    <li className="meeting-row" data-status={status} aria-label={`${title}, ${second}${live ? ', running now' : ''}`}>
      <div className="meeting-row-line">
        <span className="meeting-row-icon" aria-hidden="true"><Icon size={20} /></span>
        <div className="meeting-row-words">
          <Heading id={headingId} tabIndex={-1}>{title}</Heading>
          <p>
            {live && <strong className="meeting-row-live">Running now</strong>}
            <time dateTime={o.startAt}>{second}</time>
          </p>
        </div>
        <div className="meeting-row-actions">
          {joinable && (
            <Button type="button" size="workspace" className="button button-primary" disabled={busy} aria-label={`${starts ? 'Start' : 'Join'} ${title}`} onClick={() => onAction('join')}>
              {o.callKind === 'audio' ? <Phone aria-hidden="true" /> : <Video aria-hidden="true" />}
              {starts ? 'Start' : 'Join'}
            </Button>
          )}
          {manages && (
            <Button type="button" size="workspace" className="button button-secondary" disabled={busy} aria-label={`Guest link, ${title}`} onClick={() => onAction('link')}>
              <Link2 aria-hidden="true" /> <span className="meeting-row-word">Guest link</span>
            </Button>
          )}
          <Button type="button" variant="ghost" aria-expanded={open} aria-controls={open ? detailsId : undefined} aria-label={`Details, ${title}`} onClick={() => setOpen(!open)}>
            <span className="meeting-row-word">Details</span> <ChevronDown aria-hidden="true" className="meeting-row-arrow" />
          </Button>
        </div>
      </div>
      {asks && !open && <Answers label="Will you go?" title={title} busy={busy} onAnswer={onAnswer} />}
      {open && (
        <MeetingDetails
          id={detailsId} company={company} userId={userId} meeting={o} title={title} zone={zone} now={now} names={names} busy={busy} headingLevel={Heading}
          onAction={onAction} onAnswer={onAnswer} onRecap={onRecap}
        />
      )}
    </li>
  );
}

function MeetingDetails({ id, company, userId, meeting: o, title, zone, now, names, busy, headingLevel, onAction, onAnswer, onRecap }:
  Pick<MeetingRowProps, 'headingLevel' | 'company' | 'userId' | 'meeting' | 'zone' | 'now' | 'names' | 'busy' | 'onAction' | 'onAnswer' | 'onRecap'> & { id: string; title: string }) {
  const Under = headingLevel === 'h3' ? 'h4' : 'h5';
  const [full, setFull] = useState<Meeting | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    try {
      const next = parseMeeting(await request<unknown>(meetingPaths.one(company, o.meetingId, o.id, zone)));
      if (!next) throw new Error('missing');
      setFull(next);
    } catch {
      setFailed(true);
    }
    // Another version of the meeting is read again
  }, [company, o.meetingId, o.id, o.version, o.meetingVersion, o.response, zone]);
  useEffect(() => void load(), [load]);

  const status = occurrenceStatus(o, now);
  const planned = status === 'scheduled';
  const started = Date.parse(o.startAt) <= now || !!o.callId;
  const manages = planned && !!o.canManage;
  const managesDate = planned && !!(o.canManageOccurrence ?? o.canManage);
  const canAnswer = o.canRsvp !== false && canRespondToOccurrence(o, now);
  const answers = new Map(full?.occurrences.find((one) => one.id === o.id)?.answers?.map((one) => [one.userId, one.response]));
  const people = (full?.invitees ?? [])
    .map((one) => ({
      id: one.userId,
      name: one.userId === userId ? 'You' : names(one.userId),
      host: one.role === 'organizer',
      answer: answers.get(one.userId) ?? one.response,
    }))
    .sort((a, b) => Number(b.host) - Number(a.host) || Number(b.id === userId) - Number(a.id === userId) || a.name.localeCompare(b.name));
  const calls = [...new Set([...(o.callIds ?? []), ...(o.callId ? [o.callId] : [])])];
  const otherZone = organizerTimeLabel(o, zone);
  const more: { key: string; label: string; detail?: string; danger?: boolean; run: () => void }[] = [
    ...(planned && o.canJoin !== false ? [{ key: 'lobby', label: 'People in the meeting', detail: 'Who is in, and who waits', run: () => onAction('lobby') }] : []),
    ...(planned ? [
      { key: 'guests', label: 'Guests and their links', detail: 'People from outside the company', run: () => onAction('guests') },
      { key: 'controls', label: 'Host tools', detail: 'Roles, permissions and small groups', run: () => onAction('controls') },
    ] : []),
    ...(canAnswer && o.recurring && o.meetingVersion !== undefined && o.meetingState !== 'cancelled'
      ? [{ key: 'seriesRsvp', label: 'Answer for all dates', run: () => onAction('seriesRsvp') }] : []),
    ...(o.recurring && managesDate && !started ? [{ key: 'move', label: 'Move this date', detail: 'The other dates stay', run: () => onAction('move') }] : []),
    ...(manages && (!userId || userId === o.organizerId) ? [{ key: 'transfer', label: 'Give to another organizer', run: () => onAction('transfer') }] : []),
    ...(o.recurring && managesDate ? [{ key: 'cancelDate', label: 'Cancel this date', detail: 'The other dates stay', danger: true, run: () => onAction('cancelDate') }] : []),
    ...(manages ? [{ key: 'cancelSeries', label: o.recurring ? 'Cancel all dates' : 'Cancel meeting', danger: true, run: () => onAction('cancelSeries') }] : []),
  ];
  return (
    <div id={id} className="meeting-details" role="group" aria-label={`Details of ${title}`}>
      {canAnswer && <Answers label="Will you go?" title={title} value={o.response} busy={busy} onAnswer={onAnswer} />}
      <dl className="meeting-facts">
        <Fact name="When">
          {whenLabel(Date.parse(o.startAt), Date.parse(o.endAt), zone)}
          <small>{otherZone || timeZoneLabel(zone)}</small>
        </Fact>
        {o.organizerId && <Fact name="Host">{o.organizerId === userId ? 'You' : names(o.organizerId)}</Fact>}
        {o.recurring && <Fact name="Repeats">{o.overridden ? 'Yes. This date was moved.' : 'Yes'}</Fact>}
        {full && planned && <Fact name="Reminder">{reminderLabel(full.reminderMinutes)}</Fact>}
        {full?.description && <Fact name="Description"><span className="meeting-description">{full.description}</span></Fact>}
      </dl>
      {!full && !failed && <p role="status" className="meeting-details-note">Loading the people…</p>}
      {failed && (
        <div role="alert" className="meeting-details-note">
          The people could not be loaded. <Button type="button" size="workspace" className="button button-secondary" onClick={() => void load()}>Try again</Button>
        </div>
      )}
      {full && (
        <section className="meeting-people-answers" aria-label={`People of ${title}`}>
          <div className="meeting-people-head">
            <Under>People, {people.length}</Under>
            {manages && <Button type="button" variant="ghost" disabled={busy} onClick={() => onAction('roster')}>Change people</Button>}
          </div>
          <ul>
            {people.map((person) => (
              <li key={person.id}>
                <Avatar size="sm" aria-hidden="true"><AvatarFallback>{initials(person.name === 'You' ? names(person.id) : person.name)}</AvatarFallback></Avatar>
                <span>{person.name}</span>
                <span className="meeting-answer" data-answer={person.host ? 'host' : person.answer}>{person.host ? 'Host' : answerWords[person.answer]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="meeting-details-actions">
        {o.canTakeOver && userId && planned && (
          <Button type="button" size="workspace" className="button button-primary" disabled={busy} onClick={() => onAction('takeover')}>Take over meeting</Button>
        )}
        {manages && <Button type="button" size="workspace" className="button button-secondary" disabled={busy} onClick={() => onAction('invite')}><UserPlus aria-hidden="true" /> Invite people</Button>}
        {manages && (!started || o.recurring) && (
          <Button type="button" size="workspace" className="button button-secondary" disabled={busy} onClick={() => onAction('edit')}><Pencil aria-hidden="true" /> {o.recurring ? 'Edit series' : 'Edit meeting'}</Button>
        )}
        {status !== 'cancelled' && <Button type="button" size="workspace" className="button button-secondary" disabled={busy} onClick={() => onAction('chat')}><MessageSquare aria-hidden="true" /> Meeting chat</Button>}
        {status === 'ended' && calls.map((call, index) => (
          <Button key={call} type="button" size="workspace" className="button button-secondary" disabled={busy} onClick={() => onRecap(call)}>
            <FileText aria-hidden="true" /> {calls.length > 1 ? `Meeting recap, part ${index + 1}` : 'Meeting recap'}
          </Button>
        ))}
        {status === 'ended' && calls.length > 0 && <Button type="button" size="workspace" className="button button-secondary" disabled={busy} onClick={() => onAction('recordings')}><Video aria-hidden="true" /> Recordings</Button>}
        <a
          className="meeting-ics"
          href={`${(webEnv.VITE_API_URL ?? '').replace(/\/$/, '')}/api${meetingPaths.ics(company, o.meetingId)}`}
          download="meeting.ics"
        >
          <CalendarPlus size={16} aria-hidden="true" /> Add to my calendar
        </a>
        {more.length > 0 && <More title={title} busy={busy} rows={more} />}
      </div>
    </div>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div><dt>{name}</dt><dd>{children}</dd></div>;
}

function More({ title, busy, rows }: { title: string; busy: boolean; rows: { key: string; label: string; detail?: string; danger?: boolean; run: () => void }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="workspace" className="button button-secondary" disabled={busy} aria-label={`More for ${title}`}><Ellipsis aria-hidden="true" /> More</Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={16} className="meeting-more-menu" aria-label={`More for ${title}`}>
        {rows.map(({ key, label, detail, danger, run }) => (
          <Button key={key} type="button" variant="ghost" data-danger={danger || undefined} onClick={() => { setOpen(false); run(); }}>
            <span>{label}</span>
            {detail && <small>{detail}</small>}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
