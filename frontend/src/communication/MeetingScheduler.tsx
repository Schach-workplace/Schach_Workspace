// T036 on web: meetings in the existing Calendar view. The server expands
// every series and resolves every occurrence to UTC; this view shows them in
// the viewer's own zone, answers for the signed-in person only, and joins
// through the T038 prejoin and lobby (MeetingPrejoin: device check, then the
// server's admission) and POST /meetings/{id}/start (the server's T028 seam),
// then opens the meeting call directly. The organizer edits
// a meeting ("this and following" for a running series), moves or cancels one
// occurrence and invites people; a refusal because the meeting changed
// meanwhile (409) offers a refresh.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { CalendarPlus, ChevronDown, Clock3, DoorOpen, MessageSquare, SlidersHorizontal, Users, Video } from 'lucide-react';
import { ApiError, request } from '../data/api';
import { Modal } from '../components/UI';
import { MeetingGuestsPanel } from './MeetingGuestsPanel';
import { MemberMeetingLivePanel } from './MemberMeetingLivePanel';
import { MeetingLobbyPanel } from './MeetingLobbyPanel';
import { MeetingJoinDialog } from './MeetingJoinDialog';
import { acquireRealtime } from './realtime';
import type { PrejoinDevices } from '../../../shared/communication/meetingLobby';
import { MeetingBreakouts } from './BreakoutManager';
import { MeetingModerationPanel } from './MeetingModerationPanel';
import {
  MEETING_REMINDER_CHOICES,
  MEETING_WEEKDAYS,
  canJoinNow,
  editScopeNote,
  emptyMeetingForm,
  forgetMeetingDraft,
  meetingDraftKey,
  meetingEditForm,
  meetingEditRequest,
  meetingErrorText,
  meetingFormProblem,
  meetingNeedsRefresh,
  meetingPaths,
  meetingRequest,
  meetingRetryKey,
  occurrenceDays,
  occurrenceLabel,
  occurrenceMoveRequest,
  parseCalendar,
  parseMeeting,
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
} from '../../../shared/communication/meetings';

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
  const reload = useCallback(async () => {
    if (!enabled || !company) return;
    const mine = ++generation.current;
    try {
      const next = parseCalendar(await request<unknown>(meetingPaths.list(company, from, to, zone)));
      if (mine === generation.current) {
        setCalendar(next);
        setError('');
      }
    } catch (e) {
      if (mine === generation.current) setError(problemOf(e, 'Meetings could not be loaded. Retry.').text);
    }
  }, [company, from, to, zone, enabled]);
  useEffect(() => {
    setCalendar(null);
    void reload();
    if (!enabled) return;
    // Answers given on another device appear within a minute, or on focus.
    const timer = window.setInterval(() => void reload(), 60_000);
    const focus = () => void reload();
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

type Editing = { kind: 'edit' | 'move' | 'invite'; occurrence: MeetingOccurrence } | null;

export function MeetingAgenda({
  company,
  zone,
  occurrences,
  names,
  onChanged,
  userId = '',
  now = () => Date.now(),
  prejoinDevices,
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
}) {
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<Problem | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  // T037: the occurrence whose guests (lobby and links) are open.
  const [guestsFor, setGuestsFor] = useState<MeetingOccurrence | null>(null);
  // T040: the occurrence whose meeting chat, hands and polls are open.
  const [liveFor, setLiveFor] = useState<MeetingOccurrence | null>(null);
  // T038: the occurrence being joined (prejoin and lobby), and the one whose
  // lobby is open.
  const [joining, setJoining] = useState<MeetingOccurrence | null>(null);
  const [lobbyFor, setLobbyFor] = useState<MeetingOccurrence | null>(null);
  // T039: the occurrence whose host controls are open.
  const [controlsFor, setControlsFor] = useState<MeetingOccurrence | null>(null);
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
    <div className="meeting-agenda">
      <ProblemNotice
        problem={notice}
        onRefresh={() => {
          setNotice(null);
          onChanged();
        }}
      />
      <ul aria-label="Meetings">
        {occurrences.map((o) => {
          const cancelled = o.state === 'cancelled' || o.meetingState === 'cancelled';
          const currentTime = now();
          const started = Date.parse(o.startAt) <= currentTime || !!o.callId;
          const joinable = !cancelled && canJoinNow(o, currentTime);
          const title = o.title ?? 'Meeting';
          const time = occurrenceLabel(o, zone);
          const organizer = o.organizerId ? names(o.organizerId) : '';
          const response = o.response ?? 'needs_action';
          const label = `${title}, ${time}${cancelled ? ', cancelled' : ''}`;
          return (
            <li key={o.id} className={cancelled ? 'meeting-row cancelled' : 'meeting-row'} aria-label={label}>
              <Collapsible>
                <div className="meeting-summary">
                  <div className="meeting-main">
                    <div className="meeting-title">
                      <h4>{title}</h4>
                      <span className="meeting-status" data-response={cancelled ? 'cancelled' : response}>
                        {cancelled ? 'Cancelled' : responseLabels[response]}
                      </span>
                    </div>
                    <span className="meeting-time">
                      <Clock3 size={15} aria-hidden="true" />
                      <time dateTime={o.startAt}>
                        {time} · {zone}
                        {o.timeZone !== zone && ` (${o.localStart.slice(11)} ${o.timeZone})`}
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
                        <Video size={16} aria-hidden="true" />
                        {o.canManage && !o.callId ? 'Start meeting' : 'Join meeting'}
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
                    {!cancelled && (
                      <div className="meeting-detail-group">
                        <h5>Your response</h5>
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
                      </div>
                    )}
                    <a
                      className="meeting-ics"
                      href={`${(import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')}/api${meetingPaths.ics(company, o.meetingId)}`}
                      download="meeting.ics"
                    >
                      <CalendarPlus size={16} aria-hidden="true" /> Add to calendar (.ics)
                    </a>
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
                          <Button {...secondary} onClick={() => setGuestsFor(o)}>
                            <Users size={16} aria-hidden="true" /> Guests
                          </Button>
                          <Button {...secondary} onClick={() => setLiveFor(o)}>
                            <MessageSquare size={16} aria-hidden="true" /> Meeting chat
                          </Button>
                          <Button {...secondary} onClick={() => setControlsFor(o)}>
                            <SlidersHorizontal size={16} aria-hidden="true" /> People &amp; controls
                          </Button>
                        </div>
                      </div>
                      {(o.canManage || (o.recurring && o.canManageOccurrence)) && (
                        <div className="meeting-detail-group">
                          <h5>Organizer tools</h5>
                          <div className="meeting-details-actions">
                            {o.canManage && (
                              <Button
                                {...secondary}
                                onClick={() => setEditing({ kind: 'edit', occurrence: o })}
                              >
                                {o.recurring ? 'Edit series' : 'Edit meeting'}
                              </Button>
                            )}
                            {o.recurring && !started && (
                              <Button
                                {...secondary}
                                onClick={() => setEditing({ kind: 'move', occurrence: o })}
                              >
                                Move this one
                              </Button>
                            )}
                            {o.canManage && (
                              <Button
                                {...secondary}
                                onClick={() => setEditing({ kind: 'invite', occurrence: o })}
                              >
                                Invite
                              </Button>
                            )}
                            {o.recurring && (
                              <Button
                                {...secondary}
                                onClick={() =>
                                  void act(o.id + 'cancel1', () =>
                                    request(meetingPaths.cancel(company, o.meetingId), {
                                      method: 'POST',
                                      body: { occurrenceId: o.id, expectedVersion: o.version },
                                    }),
                                  )
                                }
                              >
                                Cancel this one
                              </Button>
                            )}
                            {o.canManage && (
                              <Button
                                {...secondary}
                                onClick={() =>
                                  void act(o.id + 'cancel', () =>
                                    request(meetingPaths.cancel(company, o.meetingId), {
                                      method: 'POST',
                                      body: { expectedVersion: o.meetingVersion ?? 0 },
                                    }),
                                  )
                                }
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
          conversationId={editing.occurrence.conversationId}
          names={names}
          onClose={() => setEditing(null)}
          onSaved={done}
        />
      )}
      {liveFor && (
        <Modal open title={`Meeting chat · ${liveFor.title ?? 'Meeting'}`} onClose={() => setLiveFor(null)}>
          <MemberMeetingLivePanel company={company} meetingId={liveFor.meetingId} occurrenceId={liveFor.id} userId={userId} />
        </Modal>
      )}
      {joining && (
        <MeetingJoinDialog company={company} userId={userId} meetingId={joining.meetingId}
          occurrenceId={joining.id} conversationId={joining.conversationId} title={joining.title ?? 'Meeting'}
          devices={prejoinDevices} onClose={() => setJoining(null)} onJoined={onChanged} />
      )}
      {lobbyFor && (
        <Modal open title={`Lobby · ${lobbyFor.title ?? 'Meeting'}`} onClose={() => setLobbyFor(null)}>
          <MeetingLobbyPanel company={company} meetingId={lobbyFor.meetingId} occurrenceId={lobbyFor.id} names={names} />
        </Modal>
      )}
      {guestsFor && (
        <Modal open title={`Guests · ${guestsFor.title ?? 'Meeting'}`} onClose={() => setGuestsFor(null)}>
          <MeetingGuestsPanel
            company={company}
            meetingId={guestsFor.meetingId}
            occurrenceId={guestsFor.id}
            canManage={!!guestsFor.canManage}
          />
        </Modal>
      )}
      {controlsFor && (
        <Modal open title={`People & controls · ${controlsFor.title ?? 'Meeting'}`} onClose={() => setControlsFor(null)}>
          <MeetingModerationPanel company={company} meetingId={controlsFor.meetingId} occurrenceId={controlsFor.id} userId={userId} />
          <MeetingBreakouts company={company} meetingId={controlsFor.meetingId} occurrenceId={controlsFor.id} />
        </Modal>
      )}
    </div>
  );
}

interface Room {
  id: string;
  title: string;
  kind: string;
}
interface Member {
  userId: string;
  displayName?: string;
  active?: boolean;
}

function useRoomMembers(company: string, conversationId: string, exclude: string) {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    if (!conversationId) {
      setMembers([]);
      return;
    }
    request<{ members?: Member[] }>(`/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(conversationId)}`)
      .then((b) => setMembers((b.members ?? []).filter((m) => m.userId !== exclude && m.active !== false)))
      .catch(() => setMembers([]));
  }, [company, conversationId, exclude]);
  return members;
}

/** Time, zone, duration, repeat and reminder fields shared by schedule and edit. */
function MeetingTimeFields({
  form,
  set,
  zone,
  repeat,
}: {
  form: MeetingForm;
  set: (patch: Partial<MeetingForm>) => void;
  zone: string;
  repeat: boolean;
}) {
  const preview = useMemo(
    () => (form.kind === 'instant' ? null : resolveWallTime(`${form.date}T${form.time}`, form.timeZone)),
    [form.kind, form.date, form.time, form.timeZone],
  );
  return (
    <>
      {form.kind !== 'instant' && (
        <>
          <label>
            Date
            <input type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />
          </label>
          <label>
            Time
            <input type="time" value={form.time} onChange={(e) => set({ time: e.target.value })} />
          </label>
        </>
      )}
      <label>
        Time zone
        <input value={form.timeZone} onChange={(e) => set({ timeZone: e.target.value.trim() })} />
      </label>
      {preview && (
        <p className="timezone-note" role="status">
          {resolutionNote(`${form.date}T${form.time}`, form.timeZone, preview.resolution) ||
            `Starts ${wallTimeIn(preview.ms, zone).replace('T', ' ')} your time (${zone}).`}
        </p>
      )}
      <label>
        Duration (minutes)
        <input type="number" min={5} max={1440} value={form.durationMinutes} onChange={(e) => set({ durationMinutes: Number(e.target.value) })} />
      </label>
      {repeat && (
        <fieldset>
          <legend>Repeat</legend>
          <select aria-label="Frequency" value={form.frequency} onChange={(e) => set({ frequency: e.target.value as MeetingForm['frequency'], byDay: [] })}>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
          <label>
            Every
            <input type="number" min={1} max={30} value={form.interval} onChange={(e) => set({ interval: Number(e.target.value) })} />
          </label>
          {form.frequency === 'weekly' &&
            MEETING_WEEKDAYS.map((d) => (
              <label key={d} className="check-field">
                <input
                  type="checkbox"
                  checked={form.byDay.includes(d)}
                  onChange={(e) => set({ byDay: e.target.checked ? [...form.byDay, d] : form.byDay.filter((x) => x !== d) })}
                />
                {d}
              </label>
            ))}
          <label>
            Number of meetings
            <input type="number" min={1} max={200} value={form.count} onChange={(e) => set({ end: 'count', count: Number(e.target.value), until: '' })} />
          </label>
        </fieldset>
      )}
      {form.kind !== 'instant' && (
        <label>
          Reminder
          <select value={form.reminderMinutes} onChange={(e) => set({ reminderMinutes: Number(e.target.value) })}>
            {MEETING_REMINDER_CHOICES.map((m) => (
              <option key={m} value={m}>
                {reminderLabel(m)}
              </option>
            ))}
          </select>
        </label>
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
              <input value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
            </label>
            <MeetingTimeFields form={form} set={set} zone={zone} repeat={form.kind === 'recurring'} />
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
  const [duration, setDuration] = useState(Math.round((Date.parse(occurrence.endAt) - Date.parse(occurrence.startAt)) / 60000));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const preview = resolveWallTime(`${date}T${time}`, occurrence.timeZone);
  async function submit() {
    if (!preview) {
      setProblem({ text: 'Choose a valid date and time.', refresh: false });
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await request(meetingPaths.occurrence(company, occurrence.meetingId, occurrence.id), {
        method: 'PATCH',
        body: occurrenceMoveRequest(occurrence, date, time, duration),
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
          <input type="number" min={5} max={1440} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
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
  conversationId,
  names,
  onClose,
  onSaved,
}: {
  company: string;
  meetingId: string;
  conversationId: string;
  names: (id: string) => string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const members = useRoomMembers(company, conversationId, '');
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
  const candidates = members.filter((m) => !invited.has(m.userId));
  async function submit() {
    if (!meeting || chosen.length === 0) return;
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
    <Modal open onClose={onClose} title="Invite people" description="Only members of the meeting's conversation can be invited.">
      <form
        className="meeting-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {meeting && candidates.length === 0 && <p className="meeting-empty">Everyone in this conversation is invited.</p>}
        <fieldset>
          <legend>Invite</legend>
          {candidates.map((m) => (
            <label key={m.userId} className="check-field">
              <input
                type="checkbox"
                checked={chosen.includes(m.userId)}
                onChange={(e) => setChosen(e.target.checked ? [...chosen, m.userId] : chosen.filter((x) => x !== m.userId))}
              />
              {m.displayName || names(m.userId) || 'Member'}
            </label>
          ))}
        </fieldset>
        <ProblemNotice problem={problem} onRefresh={() => void load()} />
        <Button type="submit" className="button button-primary" disabled={busy || chosen.length === 0}>
          Invite
        </Button>
      </form>
    </Modal>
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
  now = () => Date.now(),
  onClose,
  devices,
}: {
  company: string;
  userId: string;
  meetingId: string;
  occurrenceId: string;
  zone: string;
  now?: () => number;
  onClose: () => void;
  devices?: PrejoinDevices;
}) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [joining, setJoining] = useState(false);
  const load = useCallback(async () => {
    setProblem(null);
    try {
      setMeeting(parseMeeting(await request<unknown>(`${meetingPaths.one(company, meetingId)}?${new URLSearchParams({ timeZone: zone })}`)));
    } catch (e) {
      setProblem(problemOf(e, 'This meeting is no longer available.'));
    }
  }, [company, meetingId, zone]);
  useEffect(() => {
    void load();
  }, [load]);
  const occurrence = meeting?.occurrences.find((o) => o.id === occurrenceId);
  const cancelled = !occurrence || occurrence.state !== 'scheduled' || meeting?.state !== 'scheduled';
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
  if (joining && meeting && occurrence && !cancelled) {
    return <MeetingJoinDialog company={company} userId={userId} meetingId={meeting.id} occurrenceId={occurrence.id}
      conversationId={meeting.conversationId} title={meeting.title} devices={devices} onClose={onClose} />;
  }
  return (
    <Modal open onClose={onClose} title={meeting?.title ?? 'Meeting'} description="Meeting details">
      <div className="meeting-form">
        {meeting && occurrence && (
          <p>
            {occurrenceLabel(occurrence, zone)} · {zone}
          </p>
        )}
        {meeting && cancelled && (
          <p className="notice" role="status">
            This meeting was cancelled or moved.
          </p>
        )}
        <ProblemNotice problem={problem} onRefresh={() => void load()} />
        {meeting?.invited && occurrence && !cancelled && (
          <div className="meeting-actions" role="group" aria-label="Your response">
            {responses.map((response) => (
              <Button key={response} className="button button-secondary" disabled={busy}
                aria-pressed={(occurrence.response ?? meeting.myResponse) === response} onClick={() => void respond(response)}>
                {responseLabels[response]}
              </Button>
            ))}
          </div>
        )}
        {meeting && occurrence && !cancelled && meeting.canJoin && canJoinNow(occurrence, now()) && (
          <Button className="button button-primary" disabled={busy} onClick={() => setJoining(true)}>
            Join meeting
          </Button>
        )}
        {meeting && occurrence && !cancelled && !canJoinNow(occurrence, now()) && (
          <p className="meeting-meta">You can join from 15 minutes before the start until the end.</p>
        )}
      </div>
    </Modal>
  );
}

export function ScheduleMeetingDialog({
  company,
  userId,
  zone,
  date,
  open,
  onClose,
  onScheduled,
}: {
  company: string;
  userId: string;
  zone: string;
  date: string;
  open: boolean;
  onClose: () => void;
  onScheduled: (meeting: Meeting) => void;
}) {
  const draftKey = meetingDraftKey({ companyId: company, userId });
  const [form, setForm] = useState<MeetingForm>(() => emptyMeetingForm(zone, date));
  const [rooms, setRooms] = useState<Room[]>([]);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<MeetingForm>) => setForm((f) => ({ ...f, ...patch }));
  const members = useRoomMembers(company, form.conversationId, userId);
  useEffect(() => {
    if (!open) return;
    setForm(emptyMeetingForm(zone, date));
    setProblem('');
    request<{ conversations?: Room[] }>(`/companies/${encodeURIComponent(company)}/conversations`)
      .then((b) => setRooms((b.conversations ?? []).filter((r) => r && typeof r.id === 'string')))
      .catch(() => setProblem('Conversations could not be loaded. Retry.'));
  }, [open, company, zone, date]);
  async function submit() {
    const issue = meetingFormProblem(form);
    if (issue) {
      setProblem(issue);
      return;
    }
    setBusy(true);
    setProblem('');
    try {
      const retryKey = meetingRetryKey(draftKey, form, () => crypto.randomUUID());
      const meeting = parseMeeting(
        await request<unknown>(meetingPaths.create(company), { method: 'POST', body: { ...meetingRequest(form), retryKey } }),
      );
      if (!meeting) throw new Error('The meeting could not be loaded after saving. Try again.');
      forgetMeetingDraft(draftKey);
      onScheduled(meeting);
      onClose();
    } catch (e) {
      setProblem(problemOf(e, 'The meeting could not be scheduled. Retry; it will not be created twice.').text);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Schedule meeting" description="Selected invitees receive an invitation in Connect.">
      <form
        className="meeting-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          Conversation
          <select value={form.conversationId} onChange={(e) => set({ conversationId: e.target.value, inviteeIds: [] })}>
            <option value="">Choose a conversation</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title || (r.kind === 'dm' ? 'Direct message' : 'Conversation')}
              </option>
            ))}
          </select>
        </label>
        <label>
          Title
          <input value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
        </label>
        <fieldset>
          <legend>When</legend>
          {(['one_time', 'recurring', 'instant'] as const).map((kind) => (
            <label key={kind} className="check-field">
              <input type="radio" name="meeting-kind" checked={form.kind === kind} onChange={() => set({ kind })} />
              {kind === 'one_time' ? 'Once' : kind === 'recurring' ? 'Repeats' : 'Now (instant)'}
            </label>
          ))}
        </fieldset>
        <MeetingTimeFields form={form} set={set} zone={zone} repeat={form.kind === 'recurring'} />
        {members.length > 0 && (
          <fieldset>
            <legend>Invite</legend>
            {members.map((m) => (
              <label key={m.userId} className="check-field">
                <input
                  type="checkbox"
                  checked={form.inviteeIds.includes(m.userId)}
                  onChange={(e) =>
                    set({ inviteeIds: e.target.checked ? [...form.inviteeIds, m.userId] : form.inviteeIds.filter((x) => x !== m.userId) })
                  }
                />
                {m.displayName || 'Member'}
              </label>
            ))}
          </fieldset>
        )}
        {problem && (
          <p className="notice" role="alert">
            {problem}
          </p>
        )}
        <Button type="submit" className="button button-primary" disabled={busy}>
          {form.kind === 'instant' ? 'Start meeting' : 'Schedule'}
        </Button>
      </form>
    </Modal>
  );
}
