// T036 on web: meetings in the existing Calendar view. The server expands
// every series and resolves every occurrence to UTC; this view shows them in
// the viewer's own zone, answers for the signed-in person only, and joins
// through the T038 prejoin and lobby (MeetingPrejoin: device check, then the
// server's admission) and POST /meetings/{id}/start (the server's T028 seam),
// then opens the meeting call directly. The organizer edits
// a meeting ("this and following" for a running series), moves or cancels one
// occurrence and invites people; a refusal because the meeting changed
// meanwhile (409) offers a refresh.
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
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
import { ConnectModal, ConnectPeoplePicker, toggleConnectMember } from './ConnectModal';
import { MeetingGuestsPanel } from './MeetingGuestsPanel';
import { NewGuestLink } from './MeetingGuestLink';
import { MemberMeetingLivePanel } from './MemberMeetingLivePanel';
import { MeetingLobbyPanel } from './MeetingLobbyPanel';
import { MeetingJoinDialog } from './MeetingJoinDialog';
import { acquireRealtime } from './realtime';
import type { PrejoinDevices } from '../../../shared/communication/meetingLobby';
import { MeetingBreakouts } from './BreakoutManager';
import { MeetingModerationPanel } from './MeetingModerationPanel';
import { OccurrenceCallRecordings } from './CallRecordings';
import { chatForPeople, type MeetingApi } from '../../../shared/communication/meetingPeople';
import { moderationPaths } from '../../../shared/communication/meetingModeration';
import type { RecapPerson } from './MeetingRecap';
import './MeetingDialogs.css';
import {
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
  meetingFormProblem,
  meetingScheduleProblem,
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

type AgendaPerson = RecapPerson & { employeeId?: string; active?: boolean };

function agendaMeetings(occurrences: MeetingOccurrence[], now: number) {
  return occurrences.map((occurrence) => {
    const start = Date.parse(occurrence.startAt);
    const scheduledEnd = Date.parse(occurrence.endAt);
    const end = occurrence.endedAt ? Math.min(Date.parse(occurrence.endedAt), scheduledEnd) : scheduledEnd;
    return { occurrence, start, end, status: occurrenceStatus(occurrence, now) };
  }).sort((a, b) => {
    if (a.status !== b.status) {
      const order = { scheduled: 0, ended: 1, cancelled: 2 };
      return order[a.status] - order[b.status];
    }
    return a.status === 'ended' ? b.end - a.end : a.start - b.start;
  });
}

export function MeetingAgenda({
  company,
  zone,
  occurrences,
  names,
  onChanged,
  userId = '',
  now = Date.now,
  prejoinDevices,
  people = [],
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
  const [recapCall, setRecapCall] = useState('');
  const [recordingsFor, setRecordingsFor] = useState<MeetingOccurrence | null>(null);
  const agendaRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const focusOccurrence = (id: string) => document.getElementById(`${headingId}-${id}`) ?? agendaRef.current;
  const [, refreshClock] = useState(0);
  const currentTime = now();
  const ordered = agendaMeetings(occurrences, currentTime);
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
  if (occurrences.length === 0) return <p className="meeting-empty">No meetings on this day.</p>;
  const secondary = { variant: 'secondary' as const, size: 'workspace' as const, className: 'button button-secondary', disabled: !!busy };
  return (
    <div className="meeting-agenda" ref={agendaRef} tabIndex={-1}>
      <ProblemNotice
        problem={notice}
        onRefresh={() => {
          setNotice(null);
          onChanged();
        }}
      />
      <ul aria-label="Meetings">
        {ordered.map(({ occurrence: o, start, status }) => {
          const cancelled = status === 'cancelled';
          const started = start <= currentTime || !!o.callId;
          const scheduled = status === 'scheduled';
          const canRespond = o.canRsvp !== false && canRespondToOccurrence(o, currentTime);
          const canManage = scheduled && !!o.canManage;
          const canManageOccurrence = scheduled && !!(o.canManageOccurrence ?? o.canManage);
          const callIds = [...new Set([...(o.callIds ?? []), ...(o.callId ? [o.callId] : [])])];
          const joinable = status === 'scheduled' && o.canJoin !== false && canJoinNow(o, currentTime);
          const title = o.title ?? 'Meeting';
          const time = occurrenceLabel(o, zone);
          const organizer = o.organizerId ? names(o.organizerId) : '';
          const response = o.response ?? 'needs_action';
          const statusLabel = cancelled ? 'Cancelled' : status === 'ended' ? 'Meeting is over' : o.canTakeOver ? 'Organizer recovery available' : responseLabels[response];
          const organizerTime = organizerTimeLabel(o, zone);
          const label = `${title}, ${time}${status === 'scheduled' ? '' : `, ${statusLabel}`}`;
          return (
            <li key={o.id} className={cancelled ? 'meeting-row cancelled' : 'meeting-row'} aria-label={label}>
              <Collapsible>
                <div className="meeting-summary">
                  <div className="meeting-main">
                    <div className="meeting-title">
                      <h4 id={`${headingId}-${o.id}`} tabIndex={-1}>{title}</h4>
                      <span className="meeting-status" data-response={status === 'scheduled' ? response : status}>
                        {statusLabel}
                      </span>
                    </div>
                    <span className="meeting-time">
                      <Clock3 size={15} aria-hidden="true" />
                      <time dateTime={o.startAt}>
                        {time} · {zone}
                        {organizerTime && ` (${organizerTime})`}
                      </time>
                    </span>
                    {(organizer || o.recurring || o.overridden) && (
                      <span className="meeting-meta">
                        {[organizer && `Organizer ${organizer}`, o.recurring && 'Repeats', o.overridden && 'Moved'].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </div>
                  <div className="meeting-actions">
                    {joinable && (
                      <Button className="button button-primary" disabled={!!busy} onClick={() => setJoining(o)}>
                        {o.callKind === 'audio' ? <Phone size={16} aria-hidden="true" /> : <Video size={16} aria-hidden="true" />}
                        {o.canManage && !o.callId ? (o.callKind === 'audio' ? 'Start voice meeting' : 'Start meeting') : (o.callKind === 'audio' ? 'Join voice meeting' : 'Join meeting')}
                      </Button>
                    )}
                    {canManage && (
                      <Button {...secondary} onClick={() => setLinkFor(o)}>
                        <Link2 size={16} aria-hidden="true" /> Get guest link
                      </Button>
                    )}
                    <CollapsibleTrigger asChild>
                      <Button variant="secondary" size="workspace" className="button button-secondary meeting-options">
                        Meeting options <ChevronDown size={16} aria-hidden="true" />
                      </Button>
                    </CollapsibleTrigger>
                  </div>
                </div>
                <CollapsibleContent className="meeting-details">
                  <div className="meeting-attendee-options">
                    {canRespond && (
                      <div className="meeting-detail-group">
                        <h5>Your response</h5>
                        {o.recurring && <span className="meeting-meta">This date</span>}
                        <div
                          className="meeting-responses"
                          role="group"
                          aria-label="Respond to invitation"
                        >
                          {responses.map((r) => (
                            <Button
                              key={r}
                              {...secondary}
                              aria-pressed={o.response === r}
                              onClick={() =>
                                void act(o.id + r, () =>
                                  request(meetingPaths.rsvp(company, o.meetingId), {
                                    method: 'POST',
                                    body: {
                                      response: r,
                                      occurrenceId: o.id,
                                      expectedVersion: o.version,
                                    },
                                  }),
                                )
                              }
                            >
                              {responseLabels[r]}
                            </Button>
                          ))}
                        </div>
                        {o.recurring && o.meetingVersion !== undefined && o.meetingState !== 'cancelled' && (
                          <Button {...secondary} onClick={() => setEditing({ kind: 'seriesRsvp', occurrence: o })}>Respond to series</Button>
                        )}
                      </div>
                    )}
                    <a
                      className="meeting-ics"
                      href={`${(import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')}/api${meetingPaths.ics(company, o.meetingId)}`}
                      download="meeting.ics"
                    >
                      <CalendarPlus size={16} aria-hidden="true" /> Add to calendar (.ics)
                    </a>
                    <p className="meeting-meta">Calendar file is a snapshot. Invitations and changes are delivered in Connect.</p>
                  </div>
                  {!cancelled && (
                    <div className="meeting-tool-groups">
                      <div className="meeting-detail-group">
                        <h5>Meeting tools</h5>
                        <div className="meeting-details-actions">
                          {joinable && (
                            <Button {...secondary} onClick={() => setLobbyFor(o)}>
                              <DoorOpen size={16} aria-hidden="true" /> Lobby
                            </Button>
                          )}
                          {scheduled && <Button {...secondary} onClick={() => setGuestsFor(o)}>
                            <Users size={16} aria-hidden="true" /> Guests
                          </Button>}
                          <Button {...secondary} onClick={() => setLiveFor(o)}>
                            <MessageSquare size={16} aria-hidden="true" /> Meeting chat
                          </Button>
                          {scheduled && <Button {...secondary} onClick={() => setControlsFor(o)}>
                            <SlidersHorizontal size={16} aria-hidden="true" /> People &amp; controls
                          </Button>}
                          {status === 'ended' && callIds.map((callId, index) => (
                            <Button key={callId} {...secondary} onClick={() => setRecapCall(callId)}>
                              {callIds.length > 1 ? `Meeting recap · session ${index + 1}` : 'Meeting recap'}
                            </Button>
                          ))}
                          {status === 'ended' && callIds.length > 0 && <Button {...secondary} onClick={() => setRecordingsFor(o)}>Meeting recordings</Button>}
                        </div>
                      </div>
                      {(canManage || o.canTakeOver || (o.recurring && canManageOccurrence)) && (
                        <div className="meeting-detail-group">
                          <h5>Organizer tools</h5>
                          <div className="meeting-details-actions">
                            {o.canTakeOver && userId && <Button {...secondary} onClick={() => setEditing({ kind: 'takeover', occurrence: o })}>Take over meeting</Button>}
                            {canManage && (!started || o.recurring) && (
                              <Button
                                {...secondary}
                                onClick={() => setEditing({ kind: 'edit', occurrence: o })}
                              >
                                {o.recurring ? 'Edit series' : 'Edit meeting'}
                              </Button>
                            )}
                            {o.recurring && canManageOccurrence && !started && (
                              <Button
                                {...secondary}
                                onClick={() => setEditing({ kind: 'move', occurrence: o })}
                              >
                                Move this one
                              </Button>
                            )}
                            {canManage && (
                              <Button
                                {...secondary}
                                onClick={() => setEditing({ kind: 'invite', occurrence: o })}
                              >
                                Invite
                              </Button>
                            )}
                            {canManage && (
                              <Button {...secondary} onClick={() => setEditing({ kind: 'roster', occurrence: o })}>Manage invitees</Button>
                            )}
                            {canManage && (!userId || userId === o.organizerId) && (
                              <Button {...secondary} onClick={() => setEditing({ kind: 'transfer', occurrence: o })}>Transfer organizer</Button>
                            )}
                            {o.recurring && canManageOccurrence && (
                              <Button
                                {...secondary}
                                onClick={() => setEditing({ kind: 'cancelDate', occurrence: o })}
                              >
                                Cancel this one
                              </Button>
                            )}
                            {canManage && (
                              <Button
                                {...secondary}
                                onClick={() => setEditing({ kind: 'cancelSeries', occurrence: o })}
                              >
                                {o.recurring ? 'Cancel series' : 'Cancel meeting'}
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </CollapsibleContent>
              </Collapsible>
            </li>
          );
        })}
      </ul>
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
        <ConnectModal wide title={`Lobby · ${lobbyFor.title ?? 'Meeting'}`} description="Review who is waiting and manage admission for this meeting." onClose={() => setLobbyFor(null)}>
          <MeetingLobbyPanel company={company} meetingId={lobbyFor.meetingId} occurrenceId={lobbyFor.id} names={names} />
        </ConnectModal>
      )}
      {linkFor && (
        <ConnectModal title="Guest link" description={[linkFor.title ?? 'Meeting', occurrenceLabel(linkFor, zone)].filter(Boolean).join(', ')} onClose={() => setLinkFor(null)}>
          <NewGuestLink key={linkFor.id} company={company} meetingId={linkFor.meetingId} occurrenceId={linkFor.id} title={linkFor.title} />
        </ConnectModal>
      )}
      {guestsFor && (
        <ConnectModal title={`Guests · ${guestsFor.title ?? 'Meeting'}`} description="Share guest links and manage who enters the meeting." onClose={() => setGuestsFor(null)}>
          <MeetingGuestsPanel
            company={company}
            meetingId={guestsFor.meetingId}
            occurrenceId={guestsFor.id}
            canManage={!!guestsFor.canManage}
          />
        </ConnectModal>
      )}
      {controlsFor && (
        <ConnectModal wide title={`People & controls · ${controlsFor.title ?? 'Meeting'}`} description="Manage participants and meeting rooms." onClose={() => setControlsFor(null)} fallbackFocus={() => focusOccurrence(controlsFor.id)}>
          <div className="meeting-controls-dialog">
          <MeetingModerationPanel company={company} meetingId={controlsFor.meetingId} occurrenceId={controlsFor.id} userId={userId} />
          <MeetingBreakouts company={company} meetingId={controlsFor.meetingId} occurrenceId={controlsFor.id} />
          </div>
        </ConnectModal>
      )}
      {recordingsFor && (
        <ConnectModal wide title={`Meeting recordings · ${recordingsFor.title ?? 'Meeting'}`} description="Available recordings of this meeting." onClose={() => setRecordingsFor(null)} fallbackFocus={() => focusOccurrence(recordingsFor.id)}>
          <OccurrenceCallRecordings company={company} conversationId={recordingsFor.conversationId} occurrenceId={recordingsFor.id} people={people} />
        </ConnectModal>
      )}
      {recapCall && (
        <Suspense fallback={<p role="status">Loading meeting recap…</p>}>
          <MeetingRecap key={recapCall} company={company} call={recapCall} people={people} onClose={() => setRecapCall('')} />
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
  const title = { roster: 'Manage invitees', transfer: 'Transfer organizer', takeover: 'Take over meeting', cancelDate: 'Cancel this date', cancelSeries: occurrence.recurring ? 'Cancel series' : 'Cancel meeting', seriesRsvp: 'Respond to series' }[kind];
  const description = { roster: 'Update the meeting roster.', transfer: 'Choose who will organize future meeting dates.', takeover: 'Recover a meeting whose organizer lost access.', cancelDate: 'Cancel this meeting date.', cancelSeries: 'Cancel upcoming meeting dates.', seriesRsvp: 'Respond to future meeting dates.' }[kind];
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
    <ConnectModal title={title} description={description} onClose={onClose} fallbackFocus={fallbackFocus} closeFocus={() => saved.current ? fallbackFocus() : null}>
      <form className="meeting-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {!meeting && !problem && <p role="status">Loading meeting details…</p>}
        {meeting && !valid && <p role="status">This action is no longer available for the meeting.</p>}
        {valid && kind === 'roster' && <>
          <p>Choose attendees for this meeting. The organizer stays on the roster. Removing an invitee changes meeting access. Conversation membership and live participant removal are managed separately.</p>
          <fieldset><legend>Invitees</legend>
            {candidates.map((person) => <label key={person.userId} className="check-field">
              <input type="checkbox" checked={chosen.includes(person.userId)} disabled={busy || (person.active === false && !chosen.includes(person.userId))}
                onChange={(e) => setChosen((ids) => e.target.checked ? [...ids, person.userId] : ids.filter((id) => id !== person.userId))} />
              {labels.get(person.userId)}{person.active === false ? ' (no longer in conversation)' : ''}
            </label>)}
          </fieldset>
          <CapacityNote invitees={chosen.length} capacity={current?.capacity ?? meeting?.capacity} />
        </>}
        {valid && kind === 'transfer' && <>
          <p>The new organizer will manage the meeting and its future dates. Current session host controls are separate.</p>
          <label>New organizer
            <WorkspaceSelect aria-label="New organizer" value={recipient} disabled={busy} onValueChange={setRecipient}>
              <SelectOption value="">Choose a member</SelectOption>
              {members.map((person) => <SelectOption key={person.userId} value={person.userId}>{labels.get(person.userId)}</SelectOption>)}
            </WorkspaceSelect>
          </label>
          {recipient && <p className="meeting-meta">Transfer ownership to {labels.get(recipient)}?</p>}
        </>}
        {valid && kind === 'takeover' && <p>Take over <strong>{meeting?.title}</strong>? You will become its organizer and manage its future meeting dates and invitations.</p>}
        {valid && kind === 'seriesRsvp' && <>
          <p>Set your response for the series. Answers already saved for individual dates take precedence.</p>
          <fieldset><legend>Series response</legend>
            {responses.map((r) => <label key={r} className="check-field"><input type="radio" name="series-response" value={r} checked={response === r} onChange={() => setResponse(r)} />{responseLabels[r]}</label>)}
          </fieldset>
        </>}
        {valid && kind === 'cancelDate' && current && <p>Cancel only {occurrenceLabel(current, zone)}? Other dates remain scheduled.</p>}
        {valid && kind === 'cancelSeries' && <p>Cancel {eligible.length} remaining {eligible.length === 1 ? 'date' : 'dates'}? Completed meetings stay in history.</p>}
        {useMembers && !memberResult && <p role="status">Loading conversation members…</p>}
        {useMembers && memberResult?.failed && <div role="alert">Conversation members could not be loaded. <Button type="button" variant="outline" onClick={() => setMemberRetry((retry) => retry + 1)}>Retry</Button></div>}
        <ProblemNotice problem={problem} onRefresh={() => void load()} />
        <div className="meeting-actions">
          <Button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>Back</Button>
          <Button type="submit" className="button button-primary" disabled={!ready || busy}>{kind === 'transfer' ? 'Confirm transfer' : kind === 'takeover' ? 'Confirm takeover' : kind === 'roster' ? 'Save invitees' : kind === 'seriesRsvp' ? 'Save series response' : 'Confirm cancellation'}</Button>
        </div>
      </form>
    </ConnectModal>
  );
}

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function CapacityNote({ invitees, capacity }: { invitees: number; capacity?: number }) {
  return <>
    <FieldDescription>{invitees} of 100 invitees selected. {capacity ? `The room has ${capacity} ${capacity === 1 ? 'seat' : 'seats'}, shared by members, guests and the host.` : 'The room has a separate live participant limit.'}</FieldDescription>
    {!!capacity && invitees + 1 > capacity && <Alert><AlertDescription>There are more invitees than room seats. Some attendees may have to wait until a seat opens.</AlertDescription></Alert>}
  </>;
}

/** Time, zone, duration, repeat and reminder fields shared by schedule and edit. */
function MeetingTimeFields({
  form,
  set,
  zone,
  repeat,
  disabled,
  repeatPreview,
}: {
  form: MeetingForm;
  set: (patch: Partial<MeetingForm>) => void;
  zone: string;
  repeat: boolean;
  disabled?: boolean;
  repeatPreview?: string;
}) {
  const id = useId();
  const preview = useMemo(
    () => (form.kind === 'instant' ? null : resolveWallTime(`${form.date}T${form.time}`, form.timeZone)),
    [form.kind, form.date, form.time, form.timeZone],
  );
  const recurrencePreview = repeat ? (repeatPreview ?? meetingRecurrencePreview(form)) : '';
  return (
    <>
      {form.kind !== 'instant' && (
        <>
          <FieldGroup className="meeting-date-time">
            <Field>
              <FieldLabel htmlFor={id + '-date'}>Date</FieldLabel>
              <Input id={id + '-date'} type="date" disabled={disabled} value={form.date} onChange={(e) => set({ date: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor={id + '-time'}>Time</FieldLabel>
              <Input id={id + '-time'} type="time" disabled={disabled} value={form.time} onChange={(e) => set({ time: e.target.value })} />
            </Field>
          </FieldGroup>
        </>
      )}
      <FieldGroup className="meeting-time-options">
        <Field className="meeting-time-zone">
          <FieldLabel htmlFor={id + '-zone'}>Time zone</FieldLabel>
          <Input id={id + '-zone'} disabled={disabled} value={form.timeZone} onChange={(e) => set({ timeZone: e.target.value.trim() })} />
        </Field>
        <Field>
          <FieldLabel htmlFor={id + '-duration'}>Duration (minutes)</FieldLabel>
          <Input id={id + '-duration'} inputMode="numeric" disabled={disabled} value={form.durationMinutes} onChange={(e) => set({ durationMinutes: e.target.value })} />
        </Field>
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
      </FieldGroup>
      {preview && (
        <FieldDescription role="status">
          {resolutionNote(`${form.date}T${form.time}`, form.timeZone, preview.resolution) ||
            `Starts ${wallTimeIn(preview.ms, zone).replace('T', ' ')} your time (${zone}).`}
        </FieldDescription>
      )}
      {repeat && (
        <FieldSet className="meeting-fieldset">
          <FieldLegend variant="label">Repeat options</FieldLegend>
          <FieldGroup className="meeting-repeat-options">
            <Field>
              <FieldLabel htmlFor={id + '-frequency'}>Frequency</FieldLabel>
              <WorkspaceSelect id={id + '-frequency'} disabled={disabled} value={form.frequency} onValueChange={(value) => set({ frequency: value as MeetingForm['frequency'], byDay: [] })}>
                <SelectOption value="daily">Daily</SelectOption>
                <SelectOption value="weekly">Weekly</SelectOption>
                <SelectOption value="monthly">Monthly</SelectOption>
              </WorkspaceSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor={id + '-interval'}>Repeat interval</FieldLabel>
              <Input id={id + '-interval'} inputMode="numeric" disabled={disabled} value={form.interval} onChange={(e) => set({ interval: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor={id + '-end'}>Series ends</FieldLabel>
              <WorkspaceSelect id={id + '-end'} value={form.end} disabled={disabled} onValueChange={(value) => set({ end: value as MeetingForm['end'], until: form.until || form.date })}>
                <SelectOption value="count">After a number of meetings</SelectOption>
                <SelectOption value="until">On a date</SelectOption>
              </WorkspaceSelect>
            </Field>
            <Field>
              {form.end === 'count' ? <>
                <FieldLabel htmlFor={id + '-count'}>Number of meetings</FieldLabel>
                <Input id={id + '-count'} inputMode="numeric" disabled={disabled} value={form.count} onChange={(e) => set({ count: e.target.value })} />
              </> : <>
                <FieldLabel htmlFor={id + '-until'}>Until</FieldLabel>
                <Input id={id + '-until'} type="date" min={form.date} disabled={disabled} value={form.until} onChange={(e) => set({ until: e.target.value })} />
              </>}
            </Field>
          </FieldGroup>
          {!!recurrencePreview && <FieldDescription role="status">{recurrencePreview}</FieldDescription>}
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
              <FieldDescription>Leave weekdays empty to repeat on the first meeting’s weekday.</FieldDescription>
            </FieldSet>
          )}
        </FieldSet>
      )}
    </>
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
  async function submit() {
    if (!meeting || !initial || !form) return;
    const issue = meetingFormProblem(form);
    if (issue) {
      setProblem({ text: issue, refresh: false });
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
    <Modal open onClose={onClose} title={meeting?.kind === 'recurring' ? 'Edit series' : 'Edit meeting'} description="Invitees see the change in their calendar.">
      <form
        className="meeting-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {scope && (
          <p className="timezone-note" role="note">
            {scope}
          </p>
        )}
        {form && (
          <>
            <label>
              Title
              <input value={form.title} onChange={(e) => set({ title: e.target.value })} />
            </label>
            <label>Description<Textarea rows={3} disabled={busy} value={form.description} onChange={(e) => set({ description: e.target.value })} /></label>
            <MeetingTimeFields form={form} set={set} zone={zone} repeat={form.kind === 'recurring'} disabled={busy}
              repeatPreview={meeting && initial ? editRecurrencePreview(meeting, initial, form, now()) : undefined} />
          </>
        )}
        <ProblemNotice problem={problem} onRefresh={() => void load()} />
        <Button type="submit" className="button button-primary" disabled={busy || !form}>
          Save
        </Button>
      </form>
    </Modal>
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
    <Modal open onClose={onClose} title="Move this meeting" description={`Only this meeting moves. Time in ${occurrence.timeZone}.`}>
      <form
        className="meeting-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          Time
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <label>
          Duration (minutes)
          <input inputMode="numeric" value={duration} onChange={(e) => setDuration(e.target.value)} />
        </label>
        {preview && preview.resolution !== 'exact' && (
          <p className="timezone-note" role="status">
            {resolutionNote(`${date}T${time}`, occurrence.timeZone, preview.resolution)}
          </p>
        )}
        <ProblemNotice problem={problem} onRefresh={onSaved} />
        <Button type="submit" className="button button-primary" disabled={busy}>
          Move
        </Button>
      </form>
    </Modal>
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
  const memberResult = useRoomMembers(company, conversationId, '');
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
    if (!meeting?.canManage || busy || chosen.length === 0 || plannedInvitees > 100) return;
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
    <ConnectModal layer={layer} onClose={onClose} title="Invite people" description={meeting?.title || 'Add participants to this meeting.'}
      footer={
        <>
          {destination === 'members' && <span className="connect-modal-selection" role="status">{chosen.length} selected</span>}
          <div className="connect-modal-actions">
            <Button variant="outline" onClick={onClose}>{destination === 'guests' ? 'Done' : 'Cancel'}</Button>
            {destination === 'members' && <Button type="submit" variant="default" form={formId} disabled={!meeting?.canManage || busy || chosen.length === 0 || plannedInvitees > 100}>
              <UserPlus aria-hidden="true" data-icon="inline-start" />{busy ? 'Inviting…' : 'Invite'}
            </Button>}
          </div>
        </>
      }>
      <div className="meeting-invite-dialog">
        <ProblemNotice problem={problem} onRefresh={() => void load()} />
        {!meeting && !problem && <p role="status" className="connect-modal-hint">Loading invitation tools…</p>}
        {meeting && !meeting.canManage && <p role="status" className="connect-modal-empty">Only the meeting organizer can invite people.</p>}
        {meeting?.canManage && <>
          <div className="connect-modal-options meeting-invite-switch" role="group" aria-label="Invitation method">
            <Button type="button" variant="ghost" aria-pressed={destination === 'members'} disabled={busy} onClick={() => setDestination('members')}>
              <Users aria-hidden="true" /> Members
            </Button>
            <Button type="button" variant="ghost" aria-pressed={destination === 'guests'} disabled={busy} onClick={() => { setDestination('guests'); setGuestLinksOpened(true); }}>
              <Link2 aria-hidden="true" /> Guest link
            </Button>
          </div>
          <form id={formId} className="meeting-invite-form" hidden={destination !== 'members'} onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); void submit(); }}>
            {!memberResult && <p role="status" className="connect-modal-hint">Loading conversation members…</p>}
            {memberResult?.failed && <p role="alert" className="meeting-meta">Conversation members could not be loaded.</p>}
            {memberResult && !memberResult.failed && (candidates.length > 0 ? (
              <ConnectPeoplePicker heading="Conversation members" hint="Choose people from this meeting's conversation."
                people={candidates.map((m) => ({ id: m.userId, name: candidateLabels.get(m.userId) ?? 'Member' }))}
                selected={chosen} onPick={(id) => setChosen((current) => current.includes(id) || alreadyInvited + current.length < 100 ? toggleConnectMember(current, id) : current)}
                disabled={busy} />
            ) : <p className="connect-modal-empty" role="status">Everyone in this conversation is invited.</p>)}
            <div className="meeting-invite-capacity"><CapacityNote invitees={plannedInvitees} capacity={meeting.occurrences.find((o) => o.id === occurrenceId)?.capacity ?? meeting.capacity} /></div>
          </form>
          {guestLinksOpened && <div hidden={destination !== 'guests'}>
            <p className="connect-modal-hint meeting-guest-intro">Share a link with someone outside Workspace. They can request to join this meeting without an account.</p>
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
}: {
  company: string;
  userId: string;
  people?: readonly AgendaPerson[];
  zone: string;
  date: string;
  onClose: () => void;
  onScheduled: (meeting: Meeting) => void;
  capacity?: number;
}) {
  const draftKey = meetingDraftKey({ companyId: company, userId });
  const [form, setForm] = useState<MeetingForm>(() => recallMeetingDraft(draftKey) ?? emptyMeetingForm(zone, date));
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
  const set = (patch: Partial<MeetingForm>) => setForm((f) => ({ ...f, ...patch }));
  const rooms = meetingRoomLabels(roomList?.rooms ?? []);
  // Only a conversation that the person chose. Without one it follows from the people.
  const chosenRoom = form.conversationId !== found && rooms.has(form.conversationId) ? form.conversationId : '';
  const memberResult = useRoomMembers(company, chosenRoom, userId, memberRetry);
  const labels = meetingPersonLabels(people.filter((person) => person.id !== userId && person.active !== false));
  const isMember = (id: string) => !!memberResult?.members.some((member) => member.userId === id);
  const outside = memberResult && !memberResult.failed ? form.inviteeIds.filter((id) => !isMember(id)) : [];
  const waiting = !!chosenRoom && (!memberResult || memberResult.failed);
  useEffect(() => {
    const controller = new AbortController();
    void request<{ conversations?: MeetingRoom[] }>(`/companies/${encodeURIComponent(company)}/conversations`, {
      signal: controller.signal,
    }).then(({ conversations }) => {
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
    if (outside.length || waiting) return;
    const issue =
      !chosenRoom && !form.inviteeIds.length && !withGuests
        ? 'Choose at least one person, or let people outside the company join.'
        : meetingScheduleProblem({ ...form, conversationId: chosenRoom || 'from-people' });
    if (issue) {
      setProblem(issue);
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
          <p className="meeting-meta">This link is for the first date only. For another date, use Get guest link on that date.</p>
        )}
      </ConnectModal>
    );
  }
  return (
    <ConnectModal
      key="form"
      wide
      title="Schedule meeting"
      description="Invitations and meeting changes are delivered in Connect."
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
          <Button type="submit" form={formId} variant="default" disabled={busy || !!outside.length || waiting}>
            {busy ? 'Saving…' : form.kind === 'instant' ? 'Start meeting' : 'Schedule'}
          </Button>
        </div>
      }
    >
      <FieldGroup
        as="form"
        id={formId}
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
            const fresh = emptyMeetingForm(zone, date);
            initial.current = fresh;
            setForm(fresh);
            setFound('');
            setRestored(false);
            setProblem('');
          }}>Discard draft</Button>
        </Alert>}
        {problem && (
          <Alert ref={problemNotice} variant="destructive" tabIndex={-1}>
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        )}
        <FieldGroup className="meeting-schedule-main">
          <Field>
            <FieldLabel htmlFor={formId + '-invite'}>People</FieldLabel>
            <WorkspaceSelect
              multiple
              id={formId + '-invite'}
              placeholder={withGuests ? 'Only guests from outside' : 'Choose people'}
              aria-label="People"
              disabled={busy}
              value={form.inviteeIds}
              onValueChange={(inviteeIds) => {
                // Other people get another conversation, but not one that the person chose
                const conversationId = chosenRoom;
                setFound('');
                set({ inviteeIds, conversationId });
              }}
            >
              {[...labels].map(([id, name]) => (
                <SelectOption key={id} value={id}>{name}</SelectOption>
              ))}
            </WorkspaceSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor={formId + '-title'}>Title</FieldLabel>
            <Input
              id={formId + '-title'}
              placeholder="e.g. Weekly project sync"
              disabled={busy}
              value={form.title}
              onChange={(e) => set({ title: e.target.value })}
            />
          </Field>
        </FieldGroup>
        <Field orientation="horizontal">
          <Checkbox id={formId + '-guests'} disabled={busy} checked={withGuests} onCheckedChange={(on) => setWithGuests(on === true)} aria-describedby={formId + '-guests-hint'} />
          <FieldContent>
            <FieldLabel htmlFor={formId + '-guests'}>People outside the company can join</FieldLabel>
            <FieldDescription id={formId + '-guests-hint'}>You get a link to send right after this. You let each guest in.</FieldDescription>
          </FieldContent>
        </Field>
        <Field>
          <FieldLabel htmlFor={formId + '-description'}>Description (optional)</FieldLabel>
          <Textarea id={formId + '-description'} rows={2} disabled={busy} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        {roomList?.failed && (
          <Alert variant="destructive" className="meeting-load-message">
            <AlertDescription>Conversations could not be loaded.</AlertDescription>
            <Button type="button" variant="outline" onClick={() => {
              setRoomList(undefined);
              setRoomRetry((retry) => retry + 1);
            }}>Retry</Button>
          </Alert>
        )}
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
        <Field>
          <FieldLabel htmlFor={formId + '-room-kind'}>Meeting type</FieldLabel>
          <WorkspaceSelect id={formId + '-room-kind'} value={form.callKind} disabled={busy} onValueChange={(value) => set({ callKind: value as MeetingForm['callKind'] })}>
            <SelectOption value="video">Video meeting</SelectOption>
            <SelectOption value="audio">Voice meeting</SelectOption>
          </WorkspaceSelect>
        </Field>
        <MeetingTimeFields form={form} set={set} zone={zone} repeat={form.kind === 'recurring'} disabled={busy} />
        <Field>
          <FieldLabel htmlFor={formId + '-room'}>Conversation <span className="text-muted-foreground">(optional)</span></FieldLabel>
          <WorkspaceSelect
            id={formId + '-room'}
            aria-label="Conversation"
            disabled={busy || !roomList}
            value={chosenRoom}
            onValueChange={(conversationId) => {
              setFound('');
              set({ conversationId });
            }}
          >
            <SelectOption value="">{!roomList ? 'Loading conversations…' : withGuests && !form.inviteeIds.length ? 'Your own conversation for meetings with guests' : 'Conversation with only these people'}</SelectOption>
            {(roomList?.rooms ?? []).map((room) => (
              <SelectOption key={room.id} value={room.id}>
                {rooms.get(room.id)}
              </SelectOption>
            ))}
          </WorkspaceSelect>
          <FieldDescription>If there is no conversation yet, it is made with the meeting. Guests never see it.</FieldDescription>
        </Field>
        {chosenRoom && !memberResult && <FieldDescription role="status">Loading conversation members…</FieldDescription>}
        {memberResult?.failed && (
          <Alert variant="destructive" className="meeting-load-message">
            <AlertDescription>Conversation members could not be loaded.</AlertDescription>
            <Button type="button" variant="outline" onClick={() => setMemberRetry((retry) => retry + 1)}>Retry</Button>
          </Alert>
        )}
        {outside.length > 0 && <Alert>
          <AlertDescription>Not in this conversation: {outside.map((id) => labels.get(id) ?? 'a former member').join(', ')}.</AlertDescription>
          <Button type="button" variant="outline" disabled={busy} onClick={() => set({ conversationId: '' })}>Use a conversation with only these people</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => set({ inviteeIds: form.inviteeIds.filter(isMember) })}>Remove them from the meeting</Button>
        </Alert>}
        <CapacityNote invitees={form.inviteeIds.length} capacity={capacity} />
      </FieldGroup>
    </ConnectModal>
  );
}
