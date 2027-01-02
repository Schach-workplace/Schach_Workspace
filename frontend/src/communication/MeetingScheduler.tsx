// T036 on web: meetings in the existing Calendar view. The server expands
// every series and resolves every occurrence to UTC; this view shows them in
// the viewer's own zone, answers for the signed-in person only, and joins
// through the T038 prejoin and lobby (MeetingPrejoin: device check, then the
// server's admission) and POST /meetings/{id}/start (the server's T028 seam),
// then opens the meeting call directly. The organizer edits
// a meeting ("this and following" for a running series), moves or cancels one
// occurrence and invites people; a refusal because the meeting changed
// meanwhile (409) offers a refresh.
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { DialogClose } from '@/components/ui/dialog';
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SelectOption, WorkspaceSelect } from '@/components/ui/workspace-select';
import { CalendarPlus, ChevronDown, Clock3, DoorOpen, Link2, MessageSquare, Phone, SlidersHorizontal, UserPlus, Users, Video } from 'lucide-react';
import { ApiError, request } from '../data/api';
import { Modal } from '../components/UI';
import { ConnectModal } from './ConnectModal';
import { MeetingGuestsPanel } from './MeetingGuestsPanel';
import { NewGuestLink } from './MeetingGuestLink';
import { TakeMinutes } from './MeetingMinutes';
import { MeetingPeopleField } from './MeetingPeopleField';
import { MeetingRow, type MeetingRowAction } from './MeetingRow';
import { endOf, FIELD_ORDER, lengthLabel, MEETING_LENGTHS, scheduleIssues, timeZoneChoices, timeZoneLabel, whenLabel, type MeetingFormIssues } from './meetingForm';
import { useCompanyPeople } from './useCompanyPeople';
import { everybody } from '../../../shared/communication/companyPeople';
import { groupMeetings, type MeetingSide } from '../../../shared/communication/meetingList';
import { MemberMeetingLivePanel } from './MemberMeetingLivePanel';
import { MeetingLobbyPanel } from './MeetingLobbyPanel';
import { MeetingJoinDialog } from './MeetingJoinDialog';
import { acquireRealtime } from './realtime';
import type { PrejoinDevices } from '../../../shared/communication/meetingLobby';
import { MeetingBreakouts } from './BreakoutManager';
import { MeetingModerationPanel } from './MeetingModerationPanel';
import { OccurrenceCallRecordings } from './CallRecordings';
import { chatForPeople, readMeetingChats, type MeetingApi } from '../../../shared/communication/meetingPeople';
import { moderationPaths } from '../../../shared/communication/meetingModeration';
import type { RecapPerson } from './MeetingRecap';
import './MeetingDialogs.css';
import {
  MEETING_INVITE_LIMIT,
  MEETING_REMINDER_CHOICES,
  MEETING_WEEKDAYS,
  canJoinNow,
  canRespondToOccurrence,
  editScopeNote,
  emptyMeetingForm,
  forgetMeetingDraft,
  meetingDraftKey,
  meetingDurationProblem,
  meetingEditForm,
  meetingEditRequest,
  meetingErrorText,
  meetingPersonLabels,
  meetingRoomLabels,
  meetingNeedsRefresh,
  meetingPaths,
  meetingRecurrencePreview,
  meetingRequest,
  meetingRetryKey,
  occurrenceDays,
  occurrenceLabel,
  organizerTimeLabel,
  editRecurrencePreview,
  occurrenceStatus,
  occurrenceMoveRequest,
  loadMeetingCalendar,
  nextMeetingBoundary,
  parseMeeting,
  recallMeetingDraft,
  reminderLabel,
  resolutionNote,
  resolveWallTime,
  responseLabels,
  wallTimeIn,
  type Meeting,
  type MeetingCalendar,
  type MeetingForm,
  type MeetingOccurrence,
  type MeetingResponse,
  type MeetingRoom,
} from '../../../shared/communication/meetings';

const MeetingRecap = lazy(() => import('./MeetingRecap'));

/** The viewer's own IANA zone (an attendee abroad sees their local times). */
export function viewerTimeZone(fallback: string) {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || fallback;
  } catch {
    return fallback;
  }
}

interface Problem {
  text: string;
  /** The meeting changed meanwhile: a refresh resolves it. */
  refresh: boolean;
}

function problemOf(e: unknown, fallback: string): Problem {
  if (e instanceof ApiError) return { text: meetingErrorText(e.code, e.message || fallback), refresh: meetingNeedsRefresh(e.code) };
  return { text: fallback, refresh: false };
}

function ProblemNotice({ problem, onRefresh }: { problem: Problem | null; onRefresh: () => void }) {
  if (!problem) return null;
  return (
    <div className="notice" role="alert">
      <span>{problem.text}</span>
      {problem.refresh && (
        <Button variant="secondary" size="workspace" className="button button-secondary" onClick={onRefresh}>
          Refresh
        </Button>
      )}
    </div>
  );
}

/** The caller's meetings between from and to (civil dates in zone). */
export function useMeetingCalendar(company: string, from: string, to: string, zone: string, enabled = true, userId = '') {
  const [calendar, setCalendar] = useState<MeetingCalendar | null>(null);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const rangeBlocked = useRef(false);
  const reload = useCallback(async () => {
    if (!enabled || !company) return;
    rangeBlocked.current = false;
    const mine = ++generation.current;
    try {
      const next = await loadMeetingCalendar(company, from, to, zone, (path) => request<unknown>(path));
      if (mine === generation.current) {
        setCalendar(next);
        setError(next.complete ? '' : 'Some meetings could not be loaded. The visible list may be incomplete.');
      }
    } catch (e) {
      if (mine === generation.current) {
        rangeBlocked.current = e instanceof ApiError && e.code === 'range_too_large';
        setError(rangeBlocked.current ? 'This calendar has too many meetings for the current range. Retry the range to refresh. Previously loaded meetings may be out of date.'
          : problemOf(e, 'Meetings could not be loaded. Retry.').text + ' Previously loaded meetings may be out of date.');
      }
    }
  }, [company, from, to, zone, enabled]);
  useEffect(() => {
    setCalendar(null);
    void reload();
    if (!enabled) return;
    // Answers given on another device appear within a minute, or on focus.
    const focus = () => { if (!rangeBlocked.current) void reload(); };
    const timer = window.setInterval(focus, 60_000);
    window.addEventListener('focus', focus);
    const lease = userId ? acquireRealtime(company, userId) : null;
    const off = lease?.connection.onHint((hint) => {
      if (hint.kind === 'refetch_required' || (hint.kind === 'changed' &&
        (hint.eventKind === 'meeting_invitation' || hint.eventKind === 'meeting_updated'))) void reload();
    });
    return () => {
      generation.current++;
      window.clearInterval(timer);
      window.removeEventListener('focus', focus);
      off?.();
      lease?.release();
    };
  }, [reload, enabled, company, userId]);
  return { calendar, error, reload };
}

/** Occurrences per viewer date, for the day cells; over-midnight meetings show on every day. */
export function meetingsByDay(calendar: MeetingCalendar | null, zone: string) {
  const out = new Map<string, MeetingOccurrence[]>();
  for (const o of calendar?.occurrences ?? []) {
    for (const day of occurrenceDays(o, zone)) out.set(day, [...(out.get(day) ?? []), o]);
  }
  return out;
}

const responses: MeetingResponse[] = ['accepted', 'tentative', 'declined'];

type Editing = { kind: 'edit' | 'move' | 'invite' | 'roster' | 'transfer' | 'takeover' | 'cancelDate' | 'cancelSeries' | 'seriesRsvp'; occurrence: MeetingOccurrence } | null;

type AgendaPerson = RecapPerson & { title?: string; employeeId?: string; active?: boolean };

/** The meetings of one day: what runs or comes, then what is over, then what was cancelled. */
function dayOrder(occurrences: MeetingOccurrence[], now: number) {
  const order = { scheduled: 0, ended: 1, cancelled: 2 };
  const end = (o: MeetingOccurrence) => Math.min(o.endedAt ? Date.parse(o.endedAt) : Infinity, Date.parse(o.endAt));
  return occurrences.map((o) => ({ o, status: occurrenceStatus(o, now) }))
    .sort((a, b) => order[a.status] - order[b.status] || (a.status === 'ended' ? end(b.o) - end(a.o) : Date.parse(a.o.startAt) - Date.parse(b.o.startAt)))
    .map(({ o }) => o);
}

export function MeetingAgenda({
  company,
  zone,
  occurrences,
  names: namesOf,
  onChanged,
  userId = '',
  now = Date.now,
  prejoinDevices,
  people = [],
  side,
  empty = 'No meetings on this day.',
}: {
  company: string;
  zone: string;
  occurrences: MeetingOccurrence[];
  names: (id: string) => string;
  onChanged: () => void;
  /** T040/T039: the signed-in member (realtime reactions in the meeting
   * chat; their own moderation frames and actions). */
  userId?: string;
  now?: () => number;
  /** T038: the prejoin device seam (web getUserMedia by default; tests inject one). */
  prejoinDevices?: PrejoinDevices;
  people?: readonly AgendaPerson[];
  /** The page Meetings: grouped by Today, Tomorrow, This week. Without it these are the meetings of one day. */
  side?: MeetingSide;
  empty?: ReactNode;
}) {
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<Problem | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  // T037: the occurrence whose guests (lobby and links) are open.
  const [guestsFor, setGuestsFor] = useState<MeetingOccurrence | null>(null);
  const [linkFor, setLinkFor] = useState<MeetingOccurrence | null>(null);
  // T040: the occurrence whose meeting chat, hands and polls are open.
  const [liveFor, setLiveFor] = useState<MeetingOccurrence | null>(null);
  // T038: the occurrence being joined (prejoin and lobby), and the one whose
  // lobby is open.
  const [joining, setJoining] = useState<MeetingOccurrence | null>(null);
  const [lobbyFor, setLobbyFor] = useState<MeetingOccurrence | null>(null);
  // T039: the occurrence whose host controls are open.
  const [controlsFor, setControlsFor] = useState<MeetingOccurrence | null>(null);
  const [recap, setRecap] = useState<{ call: string; occurrence: string; title?: string } | null>(null);
  // Colleagues of other departments are not in the list of the workspace
  const directory = useCompanyPeople(company);
  const names = (id: string) => (people.some((person) => person.id === id) ? namesOf(id) : (directory.people.find((person) => person.id === id)?.name ?? namesOf(id)));
  const [recordingsFor, setRecordingsFor] = useState<MeetingOccurrence | null>(null);
  const agendaRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const focusOccurrence = (id: string) => document.getElementById(`${headingId}-${id}`) ?? agendaRef.current;
  const [, refreshClock] = useState(0);
  const currentTime = now();
  const groups = side
    ? groupMeetings(occurrences, side, { zone, now: currentTime })
    : [{ key: 'day', title: '', near: true, rows: dayOrder(occurrences, currentTime) }];
  const nextChange = Math.min(...occurrences.map((o) => nextMeetingBoundary(o, currentTime) ?? Infinity));
  useEffect(() => {
    if (!Number.isFinite(nextChange)) return;
    const delay = Math.min(Math.max(0, nextChange - now()), 2_147_483_647);
    const timer = window.setTimeout(() => {
      refreshClock((tick) => tick + 1);
      onChanged();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [currentTime, nextChange, now, onChanged]);
  useEffect(() => {
    const refresh = () => refreshClock((tick) => tick + 1);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  async function act(key: string, run: () => Promise<unknown>, after?: (result: unknown) => void) {
    setBusy(key);
    setNotice(null);
    try {
      const result = await run();
      after?.(result);
    } catch (e) {
      setNotice(problemOf(e, 'The meeting could not be updated. Retry.'));
    } finally {
      setBusy('');
      onChanged();
    }
  }
  const done = () => {
    setEditing(null);
    onChanged();
  };
  const choose = (o: MeetingOccurrence, action: MeetingRowAction) => {
    if (action === 'join') setJoining(o);
    else if (action === 'link') setLinkFor(o);
    else if (action === 'chat') setLiveFor(o);
    else if (action === 'lobby') setLobbyFor(o);
    else if (action === 'guests') setGuestsFor(o);
    else if (action === 'controls') setControlsFor(o);
    else if (action === 'recordings') setRecordingsFor(o);
    else setEditing({ kind: action, occurrence: o });
  };
  const answer = (o: MeetingOccurrence, response: MeetingResponse) =>
    void act(o.id + response, () =>
      request(meetingPaths.rsvp(company, o.meetingId), {
        method: 'POST',
        body: { response, occurrenceId: o.id, expectedVersion: o.version },
      }),
    );
  if (!groups.some((group) => group.rows.length)) return <div className="meeting-empty">{empty}</div>;
  return (
    <div className="meeting-agenda" ref={agendaRef} tabIndex={-1}>
      <ProblemNotice
        problem={notice}
        onRefresh={() => {
          setNotice(null);
          onChanged();
        }}
      />
      {groups.map((group) => (
        <section key={group.key} className="meeting-group" aria-label={group.title || undefined}>
          {group.title && <h2>{group.title}</h2>}
          <ul aria-label={group.title ? `Meetings, ${group.title}` : 'Meetings'}>
            {group.rows.map((o) => (
              <MeetingRow
                key={o.id}
                company={company}
                userId={userId}
                meeting={o}
                zone={zone}
                now={currentTime}
                near={group.near}
                names={names}
                busy={!!busy}
                headingId={`${headingId}-${o.id}`}
                headingLevel={group.title ? 'h3' : 'h4'}
                onAction={(action) => choose(o, action)}
                onAnswer={(response) => answer(o, response)}
                onRecap={(call) => setRecap({ call, occurrence: o.id, title: o.title })}
              />
            ))}
          </ul>
        </section>
      ))}
      {editing?.kind === 'edit' && (
        <EditMeetingDialog company={company} meetingId={editing.occurrence.meetingId} zone={zone} now={now} onClose={() => setEditing(null)} onSaved={done} />
      )}
      {editing?.kind === 'move' && (
        <MoveOccurrenceDialog company={company} occurrence={editing.occurrence} onClose={() => setEditing(null)} onSaved={done} />
      )}
      {editing?.kind === 'invite' && (
        <InviteDialog
          company={company}
          meetingId={editing.occurrence.meetingId}
          occurrenceId={editing.occurrence.id}
          conversationId={editing.occurrence.conversationId}
          names={names}
          onClose={() => setEditing(null)}
          onSaved={done}
        />
      )}
      {editing && (editing.kind === 'roster' || editing.kind === 'transfer' || editing.kind === 'takeover' || editing.kind === 'cancelDate' || editing.kind === 'cancelSeries' || editing.kind === 'seriesRsvp') && (
        <MeetingChangeDialog company={company} userId={userId} occurrence={editing.occurrence} kind={editing.kind} zone={zone} names={names} people={people}
          now={now} onClose={() => setEditing(null)} onSaved={done} fallbackFocus={() => focusOccurrence(editing.occurrence.id)} />
      )}
      {liveFor && (
        <MeetingHistoryDialog company={company} occurrence={liveFor} userId={userId} onClose={() => setLiveFor(null)} fallbackFocus={() => focusOccurrence(liveFor.id)} />
      )}
      {joining && (
        <MeetingJoinDialog company={company} userId={userId} meetingId={joining.meetingId}
          occurrenceId={joining.id} conversationId={joining.conversationId} title={joining.title ?? 'Meeting'}
          roomKind={joining.callKind} devices={prejoinDevices} onClose={() => setJoining(null)} onJoined={onChanged} />
      )}
      {lobbyFor && (
        <ConnectModal wide title="People in the meeting" description={`${lobbyFor.title ?? 'Meeting'}. See who is in, and let in who waits.`} onClose={() => setLobbyFor(null)}>
          <MeetingLobbyPanel company={company} meetingId={lobbyFor.meetingId} occurrenceId={lobbyFor.id} names={names} />
        </ConnectModal>
      )}
      {linkFor && (
        <ConnectModal title="Guest link" description={[linkFor.title ?? 'Meeting', occurrenceLabel(linkFor, zone)].filter(Boolean).join(', ')} onClose={() => setLinkFor(null)}>
          <NewGuestLink key={linkFor.id} company={company} meetingId={linkFor.meetingId} occurrenceId={linkFor.id} title={linkFor.title} />
        </ConnectModal>
      )}
      {guestsFor && (
        <ConnectModal title="Guests and their links" description={guestsFor.title ?? 'Meeting'} onClose={() => setGuestsFor(null)}>
          <MeetingGuestsPanel
            company={company}
            meetingId={guestsFor.meetingId}
            occurrenceId={guestsFor.id}
            canManage={!!guestsFor.canManage}
          />
        </ConnectModal>
      )}
      {controlsFor && (
        <ConnectModal wide title="Host tools" description={controlsFor.title ?? 'Meeting'} onClose={() => setControlsFor(null)} fallbackFocus={() => focusOccurrence(controlsFor.id)}>
          <div className="meeting-controls-dialog">
          <MeetingModerationPanel company={company} meetingId={controlsFor.meetingId} occurrenceId={controlsFor.id} userId={userId} />
          <MeetingBreakouts company={company} meetingId={controlsFor.meetingId} occurrenceId={controlsFor.id} />
          </div>
        </ConnectModal>
      )}
      {recordingsFor && (
        <ConnectModal wide title="Recordings" description={recordingsFor.title ?? 'Meeting'} onClose={() => setRecordingsFor(null)} fallbackFocus={() => focusOccurrence(recordingsFor.id)}>
          <OccurrenceCallRecordings company={company} conversationId={recordingsFor.conversationId} occurrenceId={recordingsFor.id} people={people} />
        </ConnectModal>
      )}
      {recap && (
        <Suspense fallback={<p role="status">Loading meeting recap…</p>}>
          <MeetingRecap key={`${recap.call} ${recap.occurrence}`} company={company} call={recap.call} occurrenceId={recap.occurrence} ofMeeting title={recap.title} people={people} onClose={() => setRecap(null)} />
        </Suspense>
      )}
    </div>
  );
}

function MeetingHistoryDialog({ company, occurrence, userId, onClose, fallbackFocus }: {
  company: string; occurrence: MeetingOccurrence; userId: string; onClose: () => void; fallbackFocus: () => HTMLElement | null;
}) {
  const [section, setSection] = useState<'chat' | 'activity'>('chat');
  return (
    <ConnectModal title={`Meeting chat · ${occurrence.title ?? 'Meeting'}`} description="Read and send messages or review meeting activity." onClose={onClose} fallbackFocus={fallbackFocus}>
      <div className="meeting-history">
        <div className="connect-modal-options meeting-history-tabs" role="group" aria-label="Meeting tools">
          <Button variant="ghost" aria-pressed={section === 'chat'} onClick={() => setSection('chat')}>Messages</Button>
          <Button variant="ghost" aria-pressed={section === 'activity'} onClick={() => setSection('activity')}>Activity</Button>
        </div>
        <MemberMeetingLivePanel company={company} meetingId={occurrence.meetingId} occurrenceId={occurrence.id} userId={userId} section={section} showStatus />
      </div>
    </ConnectModal>
  );
}

interface Member {
  userId: string;
  displayName?: string;
  active?: boolean;
}

function useRoomMembers(company: string, conversationId: string, exclude: string, retry = 0) {
  const key = JSON.stringify([company, conversationId, exclude, retry]);
  const [result, setResult] = useState<{ key: string; members: Member[]; failed: boolean }>();
  useEffect(() => {
    if (!conversationId) return;
    const controller = new AbortController();
    const path = `/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(conversationId)}`;
    void request<{ members?: Member[] }>(path, { signal: controller.signal })
      .then(({ members }) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(members)) throw new Error('Invalid conversation roster');
        setResult({
          key,
          members: members.filter((member) => member.userId !== exclude && member.active !== false),
          failed: false,
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ key, members: [], failed: true });
      });
    return () => controller.abort();
  }, [company, conversationId, exclude, key]);
  return result?.key === key ? result : undefined;
}

/** Versioned organizer, invitee, cancellation and whole-series response actions. */
function MeetingChangeDialog({ company, userId, occurrence, kind, zone, names, people, now, onClose, onSaved, fallbackFocus }: {
  company: string;
  userId: string;
  occurrence: MeetingOccurrence;
  kind: 'roster' | 'transfer' | 'takeover' | 'cancelDate' | 'cancelSeries' | 'seriesRsvp';
  zone: string;
  names: (id: string) => string;
  people?: readonly AgendaPerson[];
  now: () => number;
  onClose: () => void;
  onSaved: () => void;
  fallbackFocus: () => HTMLElement | null;
}) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [recipient, setRecipient] = useState('');
  const saved = useRef(false);
  const [response, setResponse] = useState<MeetingResponse>('accepted');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [memberRetry, setMemberRetry] = useState(0);
  const useMembers = kind === 'roster' || kind === 'transfer';
  const memberResult = useRoomMembers(company, useMembers && meeting ? meeting.conversationId : '', meeting?.organizerId ?? '', memberRetry);
  const load = useCallback(async () => {
    setProblem(null);
    setMeeting(null);
    try {
      const next = parseMeeting(await request<unknown>(meetingPaths.one(company, occurrence.meetingId)));
      if (!next) throw new Error('Missing meeting');
      setMeeting(next);
      setChosen(next.invitees.filter((person) => person.role === 'attendee').map((person) => person.userId));
      setRecipient('');
      setResponse(next.myResponse && next.myResponse !== 'needs_action' ? next.myResponse : 'accepted');
    } catch (e) {
      setProblem({ ...problemOf(e, 'The meeting could not be loaded.'), refresh: true });
    }
  }, [company, occurrence.meetingId]);
  useEffect(() => { void load(); }, [load]);
  const current = meeting?.occurrences.find((o) => o.id === occurrence.id);
  const eligible = meeting?.occurrences.filter((o) => occurrenceStatus({ ...o, meetingState: meeting.state }, now()) === 'scheduled') ?? [];
  const active = current && eligible.some((o) => o.id === current.id);
  const valid = !!meeting && (kind === 'seriesRsvp' ? meeting.invited && !meeting.nextSeriesId && eligible.length > 0
    : kind === 'cancelDate' ? !!active && !!(current?.canManageOccurrence ?? occurrence.canManageOccurrence ?? occurrence.canManage)
      : kind === 'takeover' ? !!meeting.canTakeOver && !!userId && eligible.length > 0
        : meeting.canManage && eligible.length > 0);
  const members = memberResult?.members ?? [];
  const candidates = kind === 'roster' && meeting ? [...members, ...meeting.invitees.filter((p) => p.role === 'attendee' && !members.some((m) => m.userId === p.userId)).map((p) => ({ userId: p.userId, displayName: names(p.userId), active: false }))] : members;
  const labels = meetingPersonLabels(candidates.map((person) => ({
    id: person.userId, name: person.displayName || names(person.userId) || 'Member',
    employeeId: people?.find((member) => member.id === person.userId)?.employeeId,
  })));
  const ready = valid && (!useMembers || (!!memberResult && !memberResult.failed)) && (kind !== 'transfer' || !!recipient) && (kind !== 'roster' || chosen.length <= 100);
  const allDates = occurrence.recurring;
  const words = {
    roster: { title: 'Change people', send: 'Save people' },
    transfer: { title: 'Give to another organizer', send: 'Give to this person' },
    takeover: { title: 'Take over this meeting?', send: 'Take over meeting' },
    cancelDate: { title: 'Cancel this date?', send: 'Cancel this date' },
    cancelSeries: { title: allDates ? 'Cancel all dates?' : 'Cancel this meeting?', send: allDates ? 'Cancel all dates' : 'Cancel meeting' },
    seriesRsvp: { title: 'Answer for all dates', send: 'Save answer' },
  }[kind];
  const cancels = kind === 'cancelDate' || kind === 'cancelSeries';
  const formId = useId();
  async function submit() {
    if (!meeting || !ready || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const expectedVersion = meeting.version;
      if (kind === 'roster') {
        await request(meetingPaths.one(company, meeting.id), { method: 'PATCH', body: { expectedVersion, inviteeIds: chosen } });
      } else if (kind === 'transfer' || kind === 'takeover') {
        await request(moderationPaths.organizer(company, meeting.id), { method: 'POST', body: { expectedVersion, userId: kind === 'takeover' ? userId : recipient } });
      } else if (kind === 'seriesRsvp') {
        await request(meetingPaths.rsvp(company, meeting.id), { method: 'POST', body: { expectedVersion, response } });
      } else {
        await request(meetingPaths.cancel(company, meeting.id), { method: 'POST', body: kind === 'cancelDate' && current ? { occurrenceId: current.id, expectedVersion: current.version } : { expectedVersion } });
      }
      saved.current = true;
      onSaved();
    } catch (e) {
      setProblem(problemOf(e, 'The meeting could not be updated. Retry.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ConnectModal
      title={words.title}
      description={[occurrence.title ?? meeting?.title ?? 'Meeting', kind === 'cancelDate' && occurrenceLabel(occurrence, zone)].filter(Boolean).join(', ')}
      onClose={() => { if (!busy) onClose(); }}
      fallbackFocus={fallbackFocus}
      closeFocus={() => saved.current ? fallbackFocus() : null}
      footer={
        <div className="connect-modal-actions">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{cancels ? 'Keep meeting' : 'Back'}</Button>
          <Button type="submit" form={formId} variant={cancels ? 'destructive' : 'default'} disabled={!ready || busy}>{busy ? 'Saving…' : words.send}</Button>
        </div>
      }
    >
      <FieldGroup as="form" id={formId} className="meeting-schedule-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <ProblemNotice problem={problem} onRefresh={() => void load()} />
        {!meeting && !problem && <p role="status">Loading the meeting…</p>}
        {meeting && !valid && <p role="status">This is not possible any more. The meeting is over or was changed.</p>}
        {valid && kind === 'roster' && <>
          <MeetingPeopleField
            hint="You can choose people of the chat that belongs to this meeting. Who is taken off can no longer join."
            people={candidates.map((person) => ({
              id: person.userId,
              name: labels.get(person.userId) ?? 'Member',
              title: person.active === false ? 'Not in the chat any more' : undefined,
              fixed: person.active === false && !chosen.includes(person.userId) ? 'Not in the chat any more' : undefined,
            }))}
            value={chosen}
            onChange={setChosen}
            disabled={busy}
            state={!memberResult ? 'loading' : memberResult.failed ? 'failed' : 'ready'}
            onRetry={() => setMemberRetry((retry) => retry + 1)}
          />
          <CapacityNote invitees={chosen.length} capacity={current?.capacity ?? meeting?.capacity} />
        </>}
        {valid && kind === 'transfer' && <>
          <p>This person then plans and changes the meeting and all its future dates. You stay invited.</p>
          <Field>
            <FieldLabel htmlFor={formId + '-person'}>New organizer</FieldLabel>
            <WorkspaceSelect id={formId + '-person'} value={recipient} disabled={busy} onValueChange={setRecipient}>
              <SelectOption value="">Choose a person</SelectOption>
              {members.map((person) => <SelectOption key={person.userId} value={person.userId}>{labels.get(person.userId)}</SelectOption>)}
            </WorkspaceSelect>
          </Field>
          {!memberResult && <p role="status">Loading the people…</p>}
          {memberResult?.failed && <Alert className="meeting-load-message"><AlertDescription>The people could not be loaded.</AlertDescription><Button type="button" variant="outline" onClick={() => setMemberRetry((retry) => retry + 1)}>Try again</Button></Alert>}
        </>}
        {valid && kind === 'takeover' && <p>The organizer has no access any more. You become the organizer and can change the meeting and its future dates.</p>}
        {valid && kind === 'seriesRsvp' && <FieldSet className="meeting-fieldset">
          <FieldLegend variant="label">Will you go?</FieldLegend>
          <FieldGroup className="meeting-kind-options">
            {responses.map((r) => <FieldLabel key={r} className="meeting-kind-choice"><Input type="radio" name="series-response" value={r} disabled={busy} checked={response === r} onChange={() => setResponse(r)} />{responseLabels[r]}</FieldLabel>)}
          </FieldGroup>
          <FieldDescription>A date that you answered on its own keeps that answer.</FieldDescription>
        </FieldSet>}
        {valid && kind === 'cancelDate' && <p>Only this date is cancelled. The other dates stay. Everybody who is invited is told.</p>}
        {valid && kind === 'cancelSeries' && <p>{allDates ? `${eligible.length} ${eligible.length === 1 ? 'date is' : 'dates are'} cancelled. ` : ''}Everybody who is invited is told. {allDates ? 'Dates that are over stay in Past.' : 'You cannot undo this.'}</p>}
      </FieldGroup>
    </ConnectModal>
  );
}

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Only when it matters: the present number of seats is no question for five people. */
function CapacityNote({ invitees, capacity }: { invitees: number; capacity?: number }) {
  if (!capacity || invitees + 1 <= capacity) return null;
  return <Alert role="status"><AlertDescription>{`${invitees} ${invitees === 1 ? 'person is' : 'people are'} invited, but the meeting has ${capacity} ${capacity === 1 ? 'seat' : 'seats'}. Some may have to wait until a seat is free.`}</AlertDescription></Alert>;
}

/** The words under a field that say what is wrong. The field points to them, so that a screen reader reads both. */
function FieldProblem({ id, text }: { id: string; text?: string }) {
  return text ? <p id={id} className="meeting-field-error">{text}</p> : null;
}
/** `aria-invalid` and the way to the words of FieldProblem. */
const wrong = (id: string, text?: string) => (text ? { 'aria-invalid': true, 'aria-describedby': id } : {});

type FormPart = {
  form: MeetingForm;
  set: (patch: Partial<MeetingForm>) => void;
  zone: string;
  disabled?: boolean;
  issues?: MeetingFormIssues;
};

/** Date, start, length and repeating: shared by a new meeting and an old one. */
function MeetingTimeFields({ form, set, zone, repeat, disabled, repeatPreview, issues = {} }: FormPart & { repeat: boolean; repeatPreview?: string }) {
  const id = useId();
  const [otherLength, setOtherLength] = useState(false);
  const preview = useMemo(
    () => (form.kind === 'instant' ? null : resolveWallTime(`${form.date}T${form.time}`, form.timeZone)),
    [form.kind, form.date, form.time, form.timeZone],
  );
  const typed = otherLength || !MEETING_LENGTHS.some((minutes) => String(minutes) === String(form.durationMinutes));
  const recurrencePreview = repeat ? (repeatPreview ?? meetingRecurrencePreview(form)) : '';
  const note = preview ? resolutionNote(`${form.date}T${form.time}`, form.timeZone, preview.resolution) : '';
  return (
    <>
      <FieldGroup className="meeting-when-fields">
        {form.kind !== 'instant' && (
          <>
            <Field>
              <FieldLabel htmlFor={id + '-date'}>Date</FieldLabel>
              <Input id={id + '-date'} data-field="when" type="date" disabled={disabled} value={form.date} {...wrong(id + '-when', issues.when)} onChange={(e) => set({ date: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor={id + '-time'}>Start</FieldLabel>
              <Input id={id + '-time'} type="time" disabled={disabled} value={form.time} {...wrong(id + '-when', issues.when)} onChange={(e) => set({ time: e.target.value })} />
            </Field>
          </>
        )}
        <Field>
          <FieldLabel htmlFor={id + '-length'}>Length</FieldLabel>
          <WorkspaceSelect
            id={id + '-length'}
            disabled={disabled}
            value={typed ? 'other' : String(form.durationMinutes)}
            onValueChange={(value) => {
              setOtherLength(value === 'other');
              if (value !== 'other') set({ durationMinutes: Number(value) });
            }}
          >
            {MEETING_LENGTHS.map((minutes) => <SelectOption key={minutes} value={String(minutes)}>{lengthLabel(minutes)}</SelectOption>)}
            <SelectOption value="other">Other length</SelectOption>
          </WorkspaceSelect>
        </Field>
        {typed && (
          <Field>
            <FieldLabel htmlFor={id + '-duration'}>Duration (minutes)</FieldLabel>
            <Input id={id + '-duration'} data-field="length" inputMode="numeric" disabled={disabled} value={form.durationMinutes} {...wrong(id + '-length-problem', issues.length)} onChange={(e) => set({ durationMinutes: e.target.value })} />
          </Field>
        )}
      </FieldGroup>
      <FieldProblem id={id + '-when'} text={issues.when} />
      <FieldProblem id={id + '-length-problem'} text={issues.length} />
      {preview && !issues.when && (
        <FieldDescription role="status" className="meeting-when-line">
          {note || whenLabel(preview.ms, endOf(preview.ms, form.durationMinutes), zone, form.timeZone)}
        </FieldDescription>
      )}
      {repeat && (
        <FieldSet className="meeting-fieldset">
          <FieldLegend variant="label">Repeat options</FieldLegend>
          <FieldGroup className="meeting-repeat-options">
            <Field>
              <FieldLabel htmlFor={id + '-frequency'}>How often</FieldLabel>
              <WorkspaceSelect id={id + '-frequency'} disabled={disabled} value={form.frequency} onValueChange={(value) => set({ frequency: value as MeetingForm['frequency'], byDay: [] })}>
                <SelectOption value="daily">Every day</SelectOption>
                <SelectOption value="weekly">Every week</SelectOption>
                <SelectOption value="monthly">Every month</SelectOption>
              </WorkspaceSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor={id + '-interval'}>{{ daily: 'Every how many days', weekly: 'Every how many weeks', monthly: 'Every how many months' }[form.frequency]}</FieldLabel>
              <Input id={id + '-interval'} data-field="repeat" inputMode="numeric" disabled={disabled} value={form.interval} {...wrong(id + '-repeat', issues.repeat)} onChange={(e) => set({ interval: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor={id + '-end'}>Ends</FieldLabel>
              <WorkspaceSelect id={id + '-end'} value={form.end} disabled={disabled} onValueChange={(value) => set({ end: value as MeetingForm['end'], until: form.until || form.date })}>
                <SelectOption value="count">After a number of meetings</SelectOption>
                <SelectOption value="until">On a date</SelectOption>
              </WorkspaceSelect>
            </Field>
            <Field>
              {form.end === 'count' ? <>
                <FieldLabel htmlFor={id + '-count'}>Number of meetings</FieldLabel>
                <Input id={id + '-count'} data-field="repeatEnd" inputMode="numeric" disabled={disabled} value={form.count} {...wrong(id + '-repeat-end', issues.repeatEnd)} onChange={(e) => set({ count: e.target.value })} />
              </> : <>
                <FieldLabel htmlFor={id + '-until'}>Last date</FieldLabel>
                <Input id={id + '-until'} data-field="repeatEnd" type="date" min={form.date} disabled={disabled} value={form.until} {...wrong(id + '-repeat-end', issues.repeatEnd)} onChange={(e) => set({ until: e.target.value })} />
              </>}
            </Field>
          </FieldGroup>
          {form.frequency === 'weekly' && (
            <FieldSet className="meeting-fieldset">
              <FieldLegend variant="label">Weekdays</FieldLegend>
              <FieldGroup className="meeting-weekdays">
                {MEETING_WEEKDAYS.map((day, index) => (
                  <Field orientation="horizontal" key={day}>
                    <Checkbox
                      className="meeting-weekday-check"
                      id={id + '-' + day}
                      disabled={disabled}
                      checked={form.byDay.includes(day)}
                      onCheckedChange={(checked) => set({ byDay: checked ? [...form.byDay, day] : form.byDay.filter((value) => value !== day) })}
                    />
                    <FieldLabel htmlFor={id + '-' + day}>{WEEKDAY_LABELS[index]}</FieldLabel>
                  </Field>
                ))}
              </FieldGroup>
              <FieldDescription>Choose none to repeat on the weekday of the first meeting.</FieldDescription>
            </FieldSet>
          )}
          <FieldProblem id={id + '-repeat'} text={issues.repeat} />
          <FieldProblem id={id + '-repeat-end'} text={issues.repeatEnd} />
          {!!recurrencePreview && !issues.repeat && !issues.repeatEnd && <FieldDescription role="status">{recurrencePreview}</FieldDescription>}
        </FieldSet>
      )}
    </>
  );
}

/** Reminder and time zone: most people never change them. */
function MeetingExtraFields({ form, set, disabled, issues = {} }: Omit<FormPart, 'zone'>) {
  const id = useId();
  const zones = useMemo(() => timeZoneChoices(form.timeZone), [form.timeZone]);
  return (
    <FieldGroup className="meeting-extra-fields">
      {form.kind !== 'instant' && (
        <Field>
          <FieldLabel htmlFor={id + '-reminder'}>Reminder</FieldLabel>
          <WorkspaceSelect id={id + '-reminder'} disabled={disabled} value={form.reminderMinutes} onValueChange={(value) => set({ reminderMinutes: Number(value) })}>
            {MEETING_REMINDER_CHOICES.map((minutes) => (
              <SelectOption key={minutes} value={minutes}>{reminderLabel(minutes)}</SelectOption>
            ))}
          </WorkspaceSelect>
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={id + '-zone'}>Time zone</FieldLabel>
        <select id={id + '-zone'} data-field="zone" className="meeting-zone-select" disabled={disabled} value={form.timeZone} {...wrong(id + '-zone-problem', issues.zone)} onChange={(e) => set({ timeZone: e.target.value })}>
          {zones.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
        <FieldProblem id={id + '-zone-problem'} text={issues.zone} />
      </Field>
    </FieldGroup>
  );
}

/** Edits a meeting; a running series changes from its next meeting on. */
export function EditMeetingDialog({
  company,
  meetingId,
  zone,
  now = () => Date.now(),
  onClose,
  onSaved,
}: {
  company: string;
  meetingId: string;
  zone: string;
  now?: () => number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [initial, setInitial] = useState<MeetingForm | null>(null);
  const [form, setForm] = useState<MeetingForm | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const clock = useRef(now);
  clock.current = now;
  const load = useCallback(async () => {
    setProblem(null);
    try {
      const m = parseMeeting(await request<unknown>(meetingPaths.one(company, meetingId)));
      if (!m) throw new Error('missing');
      const f = meetingEditForm(m, clock.current());
      setMeeting(m);
      setInitial(f);
      setForm(f);
    } catch (e) {
      setProblem(problemOf(e, 'The meeting could not be loaded. Retry.'));
    }
  }, [company, meetingId]);
  useEffect(() => {
    void load();
  }, [load]);
  const set = (patch: Partial<MeetingForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const formId = useId();
  const [tried, setTried] = useState(0);
  const issues: MeetingFormIssues = form ? scheduleIssues(form, { past: true }) : {};
  const shown = tried ? issues : {};
  const wanted = useRef<string | undefined>(undefined);
  wanted.current = FIELD_ORDER.find((field) => issues[field]);
  useEffect(() => {
    if (tried) document.getElementById(formId)?.querySelector<HTMLElement>(`[data-field="${wanted.current}"]`)?.focus();
  }, [tried, formId]);
  async function submit() {
    if (!meeting || !initial || !form) return;
    if (FIELD_ORDER.some((field) => issues[field])) {
      setTried((times) => times + 1);
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await request(meetingPaths.one(company, meeting.id), { method: 'PATCH', body: meetingEditRequest(meeting, initial, form) });
      onSaved();
    } catch (e) {
      setProblem(problemOf(e, 'The meeting could not be saved. Retry.'));
    } finally {
      setBusy(false);
    }
  }
  const scope = meeting ? editScopeNote(meeting, now()) : '';
  return (
    <ConnectModal
      wide
      title={meeting?.kind === 'recurring' ? 'Edit series' : 'Edit meeting'}
      description="Everybody who is invited sees the change."
      onClose={() => { if (!busy) onClose(); }}
      footer={
        <div className="connect-modal-actions">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} variant="default" disabled={busy || !form}>{busy ? 'Saving…' : 'Save changes'}</Button>
        </div>
      }
    >
      <FieldGroup
        as="form"
        id={formId}
        noValidate
        className="meeting-schedule-form"
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <ProblemNotice problem={problem} onRefresh={() => void load()} />
        {!form && !problem && <p role="status">Loading the meeting…</p>}
        {scope && <p className="timezone-note" role="note">{scope}</p>}
        {form && (
          <>
            <Field>
              <FieldLabel htmlFor={formId + '-title'}>Title</FieldLabel>
              <Input id={formId + '-title'} data-field="title" disabled={busy} value={form.title} {...wrong(formId + '-title-problem', shown.title)} onChange={(e) => set({ title: e.target.value })} />
              <FieldProblem id={formId + '-title-problem'} text={shown.title} />
            </Field>
            <Field>
              <FieldLabel htmlFor={formId + '-description'}>Description</FieldLabel>
              <Textarea id={formId + '-description'} data-field="description" rows={3} disabled={busy} value={form.description} {...wrong(formId + '-description-problem', shown.description)} onChange={(e) => set({ description: e.target.value })} />
              <FieldProblem id={formId + '-description-problem'} text={shown.description} />
            </Field>
            <MeetingTimeFields form={form} set={set} zone={zone} repeat={form.kind === 'recurring'} disabled={busy} issues={shown}
              repeatPreview={meeting && initial ? editRecurrencePreview(meeting, initial, form, now()) : undefined} />
            {/* An older server does not say it, and could not save it */}
            {meeting?.takeMinutes !== undefined && (
              <TakeMinutes value={form.takeMinutes ?? true} disabled={busy} onChange={(takeMinutes) => set({ takeMinutes })} />
            )}
            <MeetingExtraFields form={form} set={set} disabled={busy} issues={shown} />
          </>
        )}
      </FieldGroup>
    </ConnectModal>
  );
}

/** Moves one occurrence (its wall time in its own zone). */
export function MoveOccurrenceDialog({
  company,
  occurrence,
  onClose,
  onSaved,
}: {
  company: string;
  occurrence: MeetingOccurrence;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState(occurrence.localStart.slice(0, 10));
  const [time, setTime] = useState(occurrence.localStart.slice(11, 16));
  const [duration, setDuration] = useState(String(Math.round((Date.parse(occurrence.endAt) - Date.parse(occurrence.startAt)) / 60000)));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const preview = resolveWallTime(`${date}T${time}`, occurrence.timeZone);
  async function submit() {
    const issue = !preview ? 'Choose a valid date and time.' : meetingDurationProblem(duration);
    if (issue) {
      setProblem({ text: issue, refresh: false });
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await request(meetingPaths.occurrence(company, occurrence.meetingId, occurrence.id), {
        method: 'PATCH',
        body: occurrenceMoveRequest(occurrence, date, time, Number(duration)),
      });
      onSaved();
    } catch (e) {
      setProblem(problemOf(e, 'The meeting could not be moved. Retry.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ConnectModal
      title="Move this meeting"
      description={occurrence.recurring ? 'Only this date moves. The other dates stay.' : 'Everybody who is invited sees the new time.'}
      onClose={() => { if (!busy) onClose(); }}
      footer={
        <div className="connect-modal-actions">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} variant="default" disabled={busy}>{busy ? 'Moving…' : 'Move meeting'}</Button>
        </div>
      }
    >
      <FieldGroup
        as="form"
        id={formId}
        noValidate
        className="meeting-schedule-form"
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <ProblemNotice problem={problem} onRefresh={onSaved} />
        <FieldGroup className="meeting-when-fields">
          <Field>
            <FieldLabel htmlFor={formId + '-date'}>Date</FieldLabel>
            <Input id={formId + '-date'} type="date" disabled={busy} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor={formId + '-time'}>Start</FieldLabel>
            <Input id={formId + '-time'} type="time" disabled={busy} value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor={formId + '-duration'}>Duration (minutes)</FieldLabel>
            <Input id={formId + '-duration'} inputMode="numeric" disabled={busy} value={duration} onChange={(e) => setDuration(e.target.value)} />
          </Field>
        </FieldGroup>
        <FieldDescription>Times are in {timeZoneLabel(occurrence.timeZone)}.</FieldDescription>
        {preview && preview.resolution !== 'exact' && (
          <p className="timezone-note" role="status">
            {resolutionNote(`${date}T${time}`, occurrence.timeZone, preview.resolution)}
          </p>
        )}
      </FieldGroup>
    </ConnectModal>
  );
}

/** Invites room members who are not invited yet (POST /invite). */
export function InviteDialog({
  company,
  meetingId,
  occurrenceId,
  conversationId,
  names,
  onClose,
  onSaved,
  layer,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  conversationId: string;
  names: (id: string) => string;
  onClose: () => void;
  onSaved: () => void;
  layer?: number;
}) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [destination, setDestination] = useState<'members' | 'guests'>('members');
  const [guestLinksOpened, setGuestLinksOpened] = useState(false);
  const formId = useId();
  const [memberRetry, setMemberRetry] = useState(0);
  const memberResult = useRoomMembers(company, conversationId, '', memberRetry);
  const load = useCallback(async () => {
    setProblem(null);
    try {
      setMeeting(parseMeeting(await request<unknown>(meetingPaths.one(company, meetingId))));
      setChosen([]);
    } catch (e) {
      setProblem(problemOf(e, 'The meeting could not be loaded. Retry.'));
    }
  }, [company, meetingId]);
  useEffect(() => {
    void load();
  }, [load]);
  const invited = new Set(meeting?.invitees.map((i) => i.userId) ?? []);
  const candidates = (memberResult?.members ?? []).filter((m) => !invited.has(m.userId));
  const candidateLabels = meetingPersonLabels(candidates.map((m) => ({ id: m.userId, name: m.displayName || names(m.userId) || 'Member' })));
  const alreadyInvited = meeting?.invitees.filter((person) => person.role === 'attendee').length ?? 0;
  const plannedInvitees = alreadyInvited + chosen.length;
  async function submit() {
    if (!meeting?.canManage || busy || chosen.length === 0 || plannedInvitees > MEETING_INVITE_LIMIT) return;
    setBusy(true);
    setProblem(null);
    try {
      await request(meetingPaths.invite(company, meeting.id), { method: 'POST', body: { expectedVersion: meeting.version, inviteeIds: chosen } });
      onSaved();
    } catch (e) {
      setProblem(problemOf(e, 'People could not be invited. Retry.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ConnectModal layer={layer} onClose={onClose} title="Invite people" description={meeting?.title || 'Meeting'}
      footer={
        <>
          <div className="connect-modal-actions">
            <Button variant="outline" onClick={onClose}>{destination === 'guests' ? 'Done' : 'Cancel'}</Button>
            {destination === 'members' && <Button type="submit" variant="default" form={formId} disabled={!meeting?.canManage || busy || chosen.length === 0 || plannedInvitees > MEETING_INVITE_LIMIT}>
              <UserPlus aria-hidden="true" data-icon="inline-start" />{busy ? 'Inviting…' : chosen.length > 1 ? `Invite ${chosen.length} people` : 'Invite'}
            </Button>}
          </div>
        </>
      }>
      <div className="meeting-invite-dialog">
        <ProblemNotice problem={problem} onRefresh={() => void load()} />
        {!meeting && !problem && <p role="status" className="connect-modal-hint">Loading invitation tools…</p>}
        {meeting && !meeting.canManage && <p role="status" className="connect-modal-empty">Only the organizer of a planned meeting can invite people.</p>}
        {meeting?.canManage && <>
          <div className="connect-modal-options meeting-invite-switch" role="group" aria-label="Invitation method">
            <Button type="button" variant="ghost" aria-pressed={destination === 'members'} disabled={busy} onClick={() => setDestination('members')}>
              <Users aria-hidden="true" /> Colleagues
            </Button>
            <Button type="button" variant="ghost" aria-pressed={destination === 'guests'} disabled={busy} onClick={() => { setDestination('guests'); setGuestLinksOpened(true); }}>
              <Link2 aria-hidden="true" /> Guest link
            </Button>
          </div>
          <form id={formId} className="meeting-invite-form" hidden={destination !== 'members'} onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); void submit(); }}>
            {memberResult && !memberResult.failed && candidates.length === 0
              ? <p className="connect-modal-empty" role="status">Everybody in the chat of this meeting is invited. To invite somebody else, add this person to the chat first.</p>
              : <MeetingPeopleField
                  hint="You can choose people of the chat that belongs to this meeting."
                  people={candidates.map((m) => ({ id: m.userId, name: candidateLabels.get(m.userId) ?? 'Member' }))}
                  value={chosen}
                  onChange={setChosen}
                  disabled={busy}
                  most={Math.max(0, MEETING_INVITE_LIMIT - alreadyInvited)}
                  state={!memberResult ? 'loading' : memberResult.failed ? 'failed' : 'ready'}
                  onRetry={() => setMemberRetry((retry) => retry + 1)}
                />}
            <CapacityNote invitees={plannedInvitees} capacity={meeting.occurrences.find((o) => o.id === occurrenceId)?.capacity ?? meeting.capacity} />
          </form>
          {guestLinksOpened && <div hidden={destination !== 'guests'}>
            <p className="connect-modal-hint meeting-guest-intro">Send a link to somebody outside the company. They ask to join without an account, and you let them in.</p>
            <MeetingGuestsPanel company={company} meetingId={meetingId} occurrenceId={occurrenceId} canManage linksOnly />
          </div>}
        </>}
      </div>
    </ConnectModal>
  );
}

/**
 * Opening a meeting reminder: the reminded occurrence with Join (when it is
 * open), re-read from the server (a cancelled or moved occurrence says so
 * instead of offering Join).
 */
export function MeetingReminderDialog({
  company,
  userId,
  meetingId,
  occurrenceId,
  zone,
  now = Date.now,
  onClose,
  devices,
  lobbyNotice = false,
  names = () => 'Member',
}: {
  company: string;
  userId: string;
  meetingId: string;
  occurrenceId: string;
  zone: string;
  now?: () => number;
  onClose: () => void;
  devices?: PrejoinDevices;
  lobbyNotice?: boolean;
  names?: (id: string) => string;
}) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [joining, setJoining] = useState(false);
  const readGeneration = useRef(0);
  const load = useCallback(async () => {
    const generation = ++readGeneration.current;
    setProblem(null);
    try {
      const next = parseMeeting(await request<unknown>(`${meetingPaths.one(company, meetingId)}?${new URLSearchParams({ timeZone: zone })}`));
      if (generation !== readGeneration.current) return;
      if (!next) throw new Error('Missing meeting');
      setMeeting(next);
    } catch (e) {
      if (generation !== readGeneration.current) return;
      setMeeting(null);
      setProblem({ ...problemOf(e, 'This meeting is no longer available.'), refresh: true });
    }
  }, [company, meetingId, zone]);
  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener('focus', reload);
    document.addEventListener('visibilitychange', reload);
    return () => {
      ++readGeneration.current;
      window.removeEventListener('focus', reload);
      document.removeEventListener('visibilitychange', reload);
    };
  }, [load]);
  const sourceRoom = meeting?.conversationId;
  useEffect(() => {
    if (!sourceRoom) return;
    const lease = acquireRealtime(company, userId);
    const stop = lease?.connection.subscribe(sourceRoom, (hint) => {
      if (hint.kind === 'refetch_required' || (hint.kind === 'changed' && hint.eventKind === 'meeting_updated')) void load();
    });
    return () => { stop?.(); lease?.release(); };
  }, [company, userId, sourceRoom, load]);
  const entry = meeting?.occurrences.find((o) => o.id === occurrenceId);
  const occurrence = entry && meeting ? { ...entry, meetingState: meeting.state } : undefined;
  const status = occurrence ? occurrenceStatus(occurrence, now()) : undefined;
  const joinable = !!occurrence && !!meeting && (occurrence.canJoin ?? meeting.canJoin) && canJoinNow(occurrence, now());
  const nextChange = occurrence ? nextMeetingBoundary(occurrence, now()) : undefined;
  useEffect(() => {
    if (nextChange == null || !Number.isFinite(nextChange)) return;
    const timer = window.setTimeout(() => void load(), Math.min(Math.max(1, nextChange - now() + 1), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [nextChange, now, load]);
  async function respond(response: MeetingResponse) {
    if (!meeting || !occurrence) return;
    setBusy(true);
    setProblem(null);
    try {
      await request(meetingPaths.rsvp(company, meeting.id), {
        method: 'POST', body: { occurrenceId: occurrence.id, expectedVersion: occurrence.version, response },
      });
      await load();
    } catch (e) {
      setProblem(problemOf(e, 'Your response could not be saved. Retry.'));
    } finally {
      setBusy(false);
    }
  }
  if (joining && meeting && occurrence && joinable) {
    return <MeetingJoinDialog company={company} userId={userId} meetingId={meeting.id} occurrenceId={occurrence.id}
      conversationId={meeting.conversationId} title={meeting.title} roomKind={occurrence.callKind ?? meeting.callKind} devices={devices} onClose={onClose} />;
  }
  return (
    <Modal open onClose={onClose} title={meeting?.title ?? 'Meeting'} description={lobbyNotice ? 'Meeting lobby' : 'Meeting details'}>
      <div className="meeting-form">
        {meeting && occurrence && (
          <p>
            {occurrenceLabel(occurrence, zone)} · {zone}
          </p>
        )}
        {meeting && (!occurrence || status === 'cancelled') && (
          <p className="notice" role="status">
            This meeting was cancelled or moved.
          </p>
        )}
        {status === 'ended' && <p role="status">Meeting ended.</p>}
        <ProblemNotice problem={problem} onRefresh={() => void load()} />
        {lobbyNotice && occurrence && status === 'scheduled' && (
          <MeetingLobbyPanel company={company} meetingId={meeting!.id} occurrenceId={occurrence.id} names={names} />
        )}
        {meeting?.invited && occurrence && occurrence.canRsvp !== false && canRespondToOccurrence(occurrence, now()) && !lobbyNotice && (
          <div className="meeting-actions" role="group" aria-label="Your response">
            {responses.map((response) => (
              <Button key={response} className="button button-secondary" disabled={busy}
                aria-pressed={(occurrence.response ?? meeting.myResponse) === response} onClick={() => void respond(response)}>
                {responseLabels[response]}
              </Button>
            ))}
          </div>
        )}
        {meeting && occurrence && status === 'scheduled' && joinable && !lobbyNotice && (
          <Button className="button button-primary" disabled={busy} onClick={() => setJoining(true)}>
            Join meeting
          </Button>
        )}
        {meeting && occurrence && status === 'scheduled' && !canJoinNow(occurrence, now()) && !lobbyNotice && (
          <p className="meeting-meta">You can join from 15 minutes before the start until the end.</p>
        )}
      </div>
    </Modal>
  );
}

const meetingApi: MeetingApi = {
  request: (path, method, body) => request(path, { method, body }),
  isRefused: (error) => error instanceof ApiError && [403, 404].includes(error.status),
};

/** One form for one person or many (owner, 26 December 2026). Nobody has to choose a conversation. */
export function ScheduleMeetingDialog({
  company,
  userId,
  people = [],
  zone,
  date,
  onClose,
  onScheduled,
  capacity,
  kind,
}: {
  company: string;
  userId: string;
  people?: readonly AgendaPerson[];
  zone: string;
  date: string;
  onClose: () => void;
  onScheduled: (meeting: Meeting) => void;
  capacity?: number;
  /** What the button said: Start now, or plan for later. A meeting that was not finished keeps its own. */
  kind?: MeetingForm['kind'];
}) {
  const draftKey = meetingDraftKey({ companyId: company, userId });
  const [form, setForm] = useState<MeetingForm>(() => recallMeetingDraft(draftKey) ?? { ...emptyMeetingForm(zone, date), ...(kind ? { kind } : {}) });
  const [restored, setRestored] = useState(() => !!recallMeetingDraft(draftKey));
  const initial = useRef(form);
  const [roomList, setRoomList] = useState<{ rooms: MeetingRoom[]; failed: boolean }>();
  const [found, setFound] = useState(''); // the conversation that was found or made for these people
  const [roomRetry, setRoomRetry] = useState(0);
  const [memberRetry, setMemberRetry] = useState(0);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [withGuests, setWithGuests] = useState(false);
  const [planned, setPlanned] = useState<Meeting | null>(null); // made, and its guest link is shown
  const formId = useId();
  const problemNotice = useRef<HTMLDivElement>(null);
  const outsideNotice = useRef<HTMLDivElement>(null);
  const [tried, setTried] = useState(0); // how often it was sent with something missing: the first wrong field gets the cursor
  const [more, setMore] = useState(() => !!form.conversationId || !!form.description || form.callKind === 'audio' || form.timeZone !== zone);
  const directory = useCompanyPeople(company);
  const set = (patch: Partial<MeetingForm>) => setForm((f) => ({ ...f, ...patch }));
  const rooms = meetingRoomLabels(roomList?.rooms ?? []);
  // Only a conversation that the person chose. Without one it follows from the people.
  const chosenRoom = form.conversationId !== found && rooms.has(form.conversationId) ? form.conversationId : '';
  const memberResult = useRoomMembers(company, chosenRoom, userId, memberRetry);
  const colleagues = useMemo(() => {
    const all = everybody(people, directory.people, userId);
    const names = meetingPersonLabels(all.map((person) => ({ ...person, employeeId: person.employeeId || person.title })));
    return all.map(({ id, name, title, employeeId }) => {
      const label = names.get(id) ?? name;
      // Two people with the same name: the job tells them apart, or the number when there is one
      return { id, name, label, title: label === name ? title : [title, employeeId].filter(Boolean).join(', ') };
    });
  }, [people, directory.people, userId]);
  const labels = new Map(colleagues.map(({ id, label }) => [id, label]));
  const issues: MeetingFormIssues = {
    ...scheduleIssues(form),
    ...(!chosenRoom && !form.inviteeIds.length && !withGuests
      ? { people: 'Choose at least one person, or let people outside the company join.' }
      : {}),
  };
  const shown = tried ? issues : {};
  const firstIssue = FIELD_ORDER.find((field) => issues[field]);
  const wanted = useRef(firstIssue);
  wanted.current = firstIssue;
  useEffect(() => {
    if (tried) document.getElementById(formId)?.querySelector<HTMLElement>(`[data-field="${wanted.current}"]`)?.focus();
  }, [tried, formId]);
  const isMember = (id: string) => !!memberResult?.members.some((member) => member.userId === id);
  const outside = memberResult && !memberResult.failed ? form.inviteeIds.filter((id) => !isMember(id)) : [];
  const waiting = !!chosenRoom && (!memberResult || memberResult.failed);
  useEffect(() => {
    const controller = new AbortController();
    void readMeetingChats({ request: (path) => request(path, { signal: controller.signal }) }, company).then((conversations) => {
      if (controller.signal.aborted) return;
      setRoomList({
        rooms: (conversations ?? []).filter((room) => room && typeof room.id === 'string'),
        failed: false,
      });
    }).catch(() => {
      if (!controller.signal.aborted) setRoomList({ rooms: [], failed: true });
    });
    return () => controller.abort();
  }, [company, roomRetry]);
  useEffect(() => {
    if (problem) problemNotice.current?.focus();
  }, [problem]);
  async function submit() {
    if (busy) return;
    if (firstIssue) {
      if (firstIssue === 'description' || firstIssue === 'zone') setMore(true);
      setTried((times) => times + 1);
      return;
    }
    if (outside.length || waiting) {
      outsideNotice.current?.focus();
      return;
    }
    setBusy(true);
    setProblem('');
    try {
      const conversationId =
        chosenRoom ||
        found ||
        (await chatForPeople(meetingApi, company, form.inviteeIds.map((id) => ({ id, name: labels.get(id) ?? 'Member' }))));
      if (!chosenRoom) setFound(conversationId);
      const final = { ...form, conversationId };
      setForm(final);
      const retryKey = meetingRetryKey(draftKey, final, () => crypto.randomUUID());
      const meeting = parseMeeting(
        await request<unknown>(meetingPaths.create(company), { method: 'POST', body: { ...meetingRequest(final), retryKey } }),
      );
      if (!meeting) throw new Error('The meeting could not be loaded after saving. Try again.');
      forgetMeetingDraft(draftKey);
      if (withGuests && meeting.occurrences[0]) {
        setPlanned(meeting);
        return;
      }
      onScheduled(meeting);
      onClose();
    } catch (e) {
      setProblem(problemOf(e, 'The meeting could not be scheduled. Retry; it will not be created twice.').text);
    } finally {
      setBusy(false);
    }
  }
  if (planned) {
    const [first] = planned.occurrences;
    const done = () => {
      onScheduled(planned);
      onClose();
    };
    return (
      <ConnectModal
        key="planned"
        wide
        title={planned.kind === 'instant' ? 'Meeting is ready' : 'Meeting scheduled'}
        description={[planned.title, occurrenceLabel(first, zone)].filter(Boolean).join(', ')}
        onClose={done}
        footer={
          <div className="connect-modal-actions">
            <Button type="button" variant="outline" onClick={done}>{planned.kind === 'instant' ? 'Go to the meeting' : 'Done'}</Button>
          </div>
        }
      >
        <NewGuestLink company={company} meetingId={planned.id} occurrenceId={first.id} title={planned.title} />
        {planned.kind === 'recurring' && (
          <p className="meeting-meta">This link is for the first date only. For another date, press Guest link at that date.</p>
        )}
      </ConnectModal>
    );
  }
  return (
    <ConnectModal
      key="form"
      wide
      title="New meeting"
      description="Everybody you choose gets an invitation."
      onClose={() => {
        if (busy) return;
        if (restored || JSON.stringify(form) !== JSON.stringify(initial.current)) meetingRetryKey(draftKey, form, () => crypto.randomUUID());
        onClose();
      }}
      footer={
        <div className="connect-modal-actions">
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={busy}>Cancel</Button>
          </DialogClose>
          <Button type="submit" form={formId} variant="default" disabled={busy}>
            {busy ? (form.kind === 'instant' ? 'Starting…' : 'Scheduling…') : form.kind === 'instant' ? 'Start meeting' : 'Schedule meeting'}
          </Button>
        </div>
      }
    >
      <FieldGroup
        as="form"
        id={formId}
        noValidate
        className="meeting-schedule-form"
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {restored && <Alert>
          <AlertDescription>Your saved meeting draft has been restored.</AlertDescription>
          <Button type="button" variant="outline" disabled={busy} onClick={() => {
            forgetMeetingDraft(draftKey);
            const fresh = { ...emptyMeetingForm(zone, date), ...(kind ? { kind } : {}) };
            initial.current = fresh;
            setForm(fresh);
            setFound('');
            setRestored(false);
            setProblem('');
            setTried(0);
          }}>Discard draft</Button>
        </Alert>}
        {problem && (
          <Alert ref={problemNotice} variant="destructive" tabIndex={-1}>
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        )}
        <Field>
          <FieldLabel htmlFor={formId + '-title'}>Title</FieldLabel>
          <Input
            id={formId + '-title'}
            data-field="title"
            placeholder="For example, weekly project meeting"
            disabled={busy}
            value={form.title}
            {...wrong(formId + '-title-problem', shown.title)}
            onChange={(e) => set({ title: e.target.value })}
          />
          <FieldProblem id={formId + '-title-problem'} text={shown.title} />
        </Field>
        <MeetingPeopleField
          people={colleagues}
          value={form.inviteeIds}
          disabled={busy}
          state={directory.state}
          onRetry={directory.retry}
          error={shown.people}
          onChange={(inviteeIds) => {
            // Other people get another conversation, but not one that the person chose
            const conversationId = chosenRoom;
            setFound('');
            set({ inviteeIds, conversationId });
          }}
        />
        {(outside.length > 0 || memberResult?.failed || (chosenRoom && !memberResult)) && (
          <Alert ref={outsideNotice} tabIndex={-1} className="meeting-load-message">
            <AlertDescription>
              {outside.length > 0
                ? `Not in the chat “${rooms.get(chosenRoom)}”: ${outside.map((id) => labels.get(id) ?? 'a former colleague').join(', ')}.`
                : memberResult?.failed ? 'The people of the chosen chat could not be loaded.' : 'Checking who is in the chosen chat…'}
            </AlertDescription>
            {outside.length > 0 && <>
              <Button type="button" variant="outline" disabled={busy} onClick={() => set({ conversationId: '' })}>Use a chat with only these people</Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => set({ inviteeIds: form.inviteeIds.filter(isMember) })}>Remove them from the meeting</Button>
            </>}
            {memberResult?.failed && <Button type="button" variant="outline" onClick={() => setMemberRetry((retry) => retry + 1)}>Try again</Button>}
          </Alert>
        )}
        <CapacityNote invitees={form.inviteeIds.length} capacity={capacity} />
        <Field orientation="horizontal">
          <Checkbox id={formId + '-guests'} disabled={busy} checked={withGuests} onCheckedChange={(on) => setWithGuests(on === true)} aria-describedby={formId + '-guests-hint'} />
          <FieldContent>
            <FieldLabel htmlFor={formId + '-guests'}>People outside the company can join</FieldLabel>
            <FieldDescription id={formId + '-guests-hint'}>You get a link to send right after this. You let each guest in.</FieldDescription>
          </FieldContent>
        </Field>
        <TakeMinutes value={form.takeMinutes ?? true} disabled={busy} onChange={(takeMinutes) => set({ takeMinutes })} />
        <FieldSet className="meeting-fieldset">
          <FieldLegend variant="label">When</FieldLegend>
          <FieldGroup className="meeting-kind-options">
            {([['one_time', 'Once'], ['recurring', 'Repeats'], ['instant', 'Start now']] as const).map(([kind, label]) => (
              <FieldLabel key={kind} className="meeting-kind-choice">
                <Input
                  type="radio"
                  name={formId + '-kind'}
                  checked={form.kind === kind}
                  disabled={busy}
                  onChange={() => set({ kind })}
                />
                {label}
              </FieldLabel>
            ))}
          </FieldGroup>
        </FieldSet>
        <MeetingTimeFields form={form} set={set} zone={zone} repeat={form.kind === 'recurring'} disabled={busy} issues={shown} />
        <Collapsible open={more} onOpenChange={setMore} className="meeting-more">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" className="meeting-options">
              More options <ChevronDown aria-hidden="true" />
            </Button>
          </CollapsibleTrigger>
          {!more && <FieldDescription>Description, video or voice, chat, reminder and time zone.</FieldDescription>}
          <CollapsibleContent className="meeting-more-fields">
            <Field>
              <FieldLabel htmlFor={formId + '-description'}>Description</FieldLabel>
              <Textarea id={formId + '-description'} data-field="description" rows={3} disabled={busy} value={form.description} {...wrong(formId + '-description-problem', shown.description)} onChange={(e) => set({ description: e.target.value })} />
              <FieldProblem id={formId + '-description-problem'} text={shown.description} />
            </Field>
            <Field>
              <FieldLabel htmlFor={formId + '-room-kind'}>Meeting type</FieldLabel>
              <WorkspaceSelect id={formId + '-room-kind'} value={form.callKind} disabled={busy} onValueChange={(value) => set({ callKind: value as MeetingForm['callKind'] })}>
                <SelectOption value="video">Video meeting</SelectOption>
                <SelectOption value="audio">Voice meeting</SelectOption>
              </WorkspaceSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor={formId + '-room'}>Chat</FieldLabel>
              <WorkspaceSelect
                id={formId + '-room'}
                disabled={busy || !roomList}
                value={chosenRoom}
                aria-describedby={formId + '-room-hint'}
                onValueChange={(conversationId) => {
                  setFound('');
                  set({ conversationId });
                }}
              >
                <SelectOption value="">{!roomList ? 'Loading chats…' : withGuests && !form.inviteeIds.length ? 'Your own chat for meetings with guests' : 'Chat with only these people'}</SelectOption>
                {(roomList?.rooms ?? []).map((room) => (
                  <SelectOption key={room.id} value={room.id}>
                    {rooms.get(room.id)}
                  </SelectOption>
                ))}
              </WorkspaceSelect>
              <FieldDescription id={formId + '-room-hint'}>If there is no chat yet, it is made with the meeting. Guests never see it.</FieldDescription>
            </Field>
            {roomList?.failed && (
              <Alert variant="destructive" className="meeting-load-message">
                <AlertDescription>Your chats could not be loaded.</AlertDescription>
                <Button type="button" variant="outline" onClick={() => {
                  setRoomList(undefined);
                  setRoomRetry((retry) => retry + 1);
                }}>Try again</Button>
              </Alert>
            )}
            <MeetingExtraFields form={form} set={set} disabled={busy} issues={shown} />
          </CollapsibleContent>
        </Collapsible>
      </FieldGroup>
    </ConnectModal>
  );
}
