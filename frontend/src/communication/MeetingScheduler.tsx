// T036 on web: meetings in the existing Calendar view. The server expands
// every series and resolves every occurrence to UTC; this view shows them in
// the viewer's own zone, answers for the signed-in person only, and joins
// through the T038 prejoin and lobby (MeetingPrejoin: device check, then the
// server's admission) and POST /meetings/{id}/start (the server's T028 seam),
// then opens the meeting's conversation where the call is.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError, request } from '../data/api';
import { Modal } from '../components/UI';
import { MeetingGuestsPanel } from './MeetingGuestsPanel';
import { MeetingLobbyPanel } from './MeetingLobbyPanel';
import { MeetingPrejoin } from './MeetingPrejoin';
import type { PrejoinDevices } from '../../../shared/communication/meetingLobby';
import {
  MEETING_REMINDER_CHOICES,
  MEETING_WEEKDAYS,
  canJoinNow,
  emptyMeetingForm,
  forgetMeetingDraft,
  meetingDraftKey,
  meetingErrorText,
  meetingFormProblem,
  meetingPaths,
  meetingRequest,
  meetingRetryKey,
  occurrenceDate,
  occurrenceLabel,
  parseCalendar,
  parseMeeting,
  reminderLabel,
  resolutionNote,
  resolveWallTime,
  responseLabels,
  wallTimeIn,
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

function errorText(e: unknown, fallback: string) {
  if (e instanceof ApiError) return meetingErrorText(e.code, e.message || fallback);
  return fallback;
}

/** The caller's meetings between from and to (civil dates in zone). */
export function useMeetingCalendar(company: string, from: string, to: string, zone: string, enabled = true) {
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
      if (mine === generation.current) setError(errorText(e, 'Meetings could not be loaded. Retry.'));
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
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', focus);
    };
  }, [reload, enabled]);
  return { calendar, error, reload };
}

/** Occurrences per viewer date, for the day cells. */
export function meetingsByDay(calendar: MeetingCalendar | null, zone: string) {
  const out = new Map<string, MeetingOccurrence[]>();
  for (const o of calendar?.occurrences ?? []) {
    const day = o.viewerLocalStart?.slice(0, 10) || occurrenceDate(o, zone);
    out.set(day, [...(out.get(day) ?? []), o]);
  }
  return out;
}

const responses: MeetingResponse[] = ['accepted', 'tentative', 'declined'];

export function MeetingAgenda({
  company,
  zone,
  occurrences,
  names,
  onChanged,
  onOpenRoom,
  now = () => Date.now(),
  prejoinDevices,
}: {
  company: string;
  zone: string;
  occurrences: MeetingOccurrence[];
  names: (id: string) => string;
  onChanged: () => void;
  onOpenRoom: (conversationId: string) => void;
  now?: () => number;
  /** T038: the prejoin device seam (web getUserMedia by default; tests inject one). */
  prejoinDevices?: PrejoinDevices;
}) {
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  // T037: the occurrence whose guests (lobby and links) are open.
  const [guestsFor, setGuestsFor] = useState<MeetingOccurrence | null>(null);
  // T038: the occurrence being joined (prejoin and lobby), and the one whose
  // lobby is open.
  const [joining, setJoining] = useState<MeetingOccurrence | null>(null);
  const [lobbyFor, setLobbyFor] = useState<MeetingOccurrence | null>(null);
  async function act(key: string, run: () => Promise<unknown>, after?: (result: unknown) => void) {
    setBusy(key);
    setNotice('');
    try {
      const result = await run();
      after?.(result);
    } catch (e) {
      setNotice(errorText(e, 'The meeting could not be updated. Retry.'));
    } finally {
      setBusy('');
      onChanged();
    }
  }
  if (occurrences.length === 0) return <p className="meeting-empty">No meetings on this day.</p>;
  return (
    <div className="meeting-agenda">
      {notice && (
        <p className="notice" role="alert">
          {notice}
        </p>
      )}
      <ul aria-label="Meetings">
        {occurrences.map((o) => {
          const cancelled = o.state === 'cancelled' || o.meetingState === 'cancelled';
          const label = `${o.title ?? 'Meeting'}, ${occurrenceLabel(o, zone)}${cancelled ? ', cancelled' : ''}`;
          return (
            <li key={o.id} className={cancelled ? 'meeting-row cancelled' : 'meeting-row'} aria-label={label}>
              <div className="meeting-main">
                <strong>{o.title ?? 'Meeting'}</strong>
                <span>
                  {occurrenceLabel(o, zone)} · {zone}
                  {o.timeZone !== zone && ` (${o.localStart.slice(11)} ${o.timeZone})`}
                </span>
                <span className="meeting-meta">
                  {cancelled ? 'Cancelled' : responseLabels[o.response ?? 'needs_action']}
                  {o.recurring && ' · Repeats'}
                  {o.organizerId && ` · Organizer ${names(o.organizerId)}`}
                </span>
              </div>
              {!cancelled && (
                <div className="meeting-actions">
                  {responses.map((r) => (
                    <Button
                      key={r}
                      variant="secondary"
                      size="workspace"
                      className="button button-secondary"
                      aria-pressed={o.response === r}
                      disabled={!!busy}
                      onClick={() =>
                        void act(o.id + r, () =>
                          request(meetingPaths.rsvp(company, o.meetingId), {
                            method: 'POST',
                            body: { response: r, occurrenceId: o.id, expectedVersion: o.version },
                          }),
                        )
                      }
                    >
                      {responseLabels[r]}
                    </Button>
                  ))}
                  {canJoinNow(o, now()) && (
                    <Button className="button button-primary" disabled={!!busy} onClick={() => setJoining(o)}>
                      Join
                    </Button>
                  )}
                  {canJoinNow(o, now()) && (
                    <Button
                      variant="secondary"
                      size="workspace"
                      className="button button-secondary"
                      onClick={() => setLobbyFor(o)}
                    >
                      Lobby
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary"
                    onClick={() => setGuestsFor(o)}
                  >
                    Guests
                  </Button>
                  {o.canManage && (
                    <>
                      {o.recurring && (
                        <Button
                          variant="secondary"
                          size="workspace"
                          className="button button-secondary"
                          disabled={!!busy}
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
                      <Button
                        variant="secondary"
                        size="workspace"
                        className="button button-secondary"
                        disabled={!!busy}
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
                    </>
                  )}
                </div>
              )}
              <a
                className="meeting-ics"
                href={`${(import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')}/api${meetingPaths.ics(company, o.meetingId)}`}
                download="meeting.ics"
              >
                Add to calendar (.ics)
              </a>
            </li>
          );
        })}
      </ul>
      {joining && (
        <Modal open title={`Join · ${joining.title ?? 'Meeting'}`} onClose={() => setJoining(null)}>
          <MeetingPrejoin
            company={company}
            meetingId={joining.meetingId}
            occurrenceId={joining.id}
            conversationId={joining.conversationId}
            title={joining.title ?? 'Meeting'}
            devices={prejoinDevices}
            onClose={() => setJoining(null)}
            onJoined={(room) => {
              setJoining(null);
              onChanged();
              onOpenRoom(room);
            }}
          />
        </Modal>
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
  onScheduled: (conversationId: string, callId?: string) => void;
}) {
  const draftKey = meetingDraftKey({ companyId: company, userId });
  const [form, setForm] = useState<MeetingForm>(() => emptyMeetingForm(zone, date));
  const [rooms, setRooms] = useState<Room[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<MeetingForm>) => setForm((f) => ({ ...f, ...patch }));
  useEffect(() => {
    if (!open) return;
    setForm(emptyMeetingForm(zone, date));
    setProblem('');
    request<{ conversations?: Room[] }>(`/companies/${encodeURIComponent(company)}/conversations`)
      .then((b) => setRooms((b.conversations ?? []).filter((r) => r && typeof r.id === 'string')))
      .catch(() => setProblem('Conversations could not be loaded. Retry.'));
  }, [open, company, zone, date]);
  useEffect(() => {
    if (!form.conversationId) {
      setMembers([]);
      return;
    }
    request<{ members?: Member[] }>(`/companies/${encodeURIComponent(company)}/conversations/${encodeURIComponent(form.conversationId)}`)
      .then((b) => setMembers((b.members ?? []).filter((m) => m.userId !== userId && m.active !== false)))
      .catch(() => setMembers([]));
  }, [company, form.conversationId, userId]);
  const preview = useMemo(
    () => (form.kind === 'instant' ? null : resolveWallTime(`${form.date}T${form.time}`, form.timeZone)),
    [form.kind, form.date, form.time, form.timeZone],
  );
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
      forgetMeetingDraft(draftKey);
      onScheduled(meeting?.conversationId ?? form.conversationId, meeting?.callId);
      onClose();
    } catch (e) {
      setProblem(errorText(e, 'The meeting could not be scheduled. Retry; it will not be created twice.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Schedule meeting" description="Invitees get a reminder and can answer for themselves.">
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
        {form.kind === 'recurring' && (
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
              <input type="number" min={1} max={200} value={form.count} onChange={(e) => set({ end: 'count', count: Number(e.target.value) })} />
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
