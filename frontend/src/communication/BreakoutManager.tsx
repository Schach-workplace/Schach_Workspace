// T042: how a host or co-host runs breakout rooms: plan rooms and people,
// open them, move people while they are open, send one announcement to every
// room, and close now or with a countdown. The server checks, audits and
// enforces every action; this only shows its state and sends requests.
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError } from '../data/api';
import { businessKey } from '../data/businessAttempts';
import { communicationRequest } from './api';
import type { CompanyRequest } from './joinCall';
import {
  BREAKOUT_POLL_MS,
  BREAKOUT_COUNTDOWNS,
  MAX_BREAKOUT_ANNOUNCEMENT,
  MAX_BREAKOUT_ROOMS,
  MAX_BREAKOUT_ROOM_NAME,
  breakoutErrorText,
  breakoutPaths,
  countdownText,
  parseBreakouts,
  planRequest,
  secondsLeft,
  splitIntoRooms,
  type BreakoutPerson,
  type BreakoutView,
} from '../../../shared/communication/breakouts';

export function breakoutFailure(e: unknown, fallback: string) {
  return e instanceof ApiError ? breakoutErrorText(e.code, e.message) : fallback;
}

/** The running countdown, on the server's clock, as of when view was read. */
export function BreakoutCountdown({ view }: { view: Pick<BreakoutView, 'closesAt' | 'serverTime'> }) {
  const [read, setRead] = useState(() => ({ view, at: Date.now() }));
  const [now, setNow] = useState(() => Date.now());
  if (read.view !== view) setRead({ view, at: Date.now() });
  useEffect(() => {
    if (!view.closesAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [view.closesAt]);
  const left = secondsLeft(view, now - read.at);
  return left === null ? null : (
    <p className="breakout-countdown" role="timer">
      {countdownText(left)}
    </p>
  );
}

interface DraftRoom {
  id?: string;
  name: string;
  people: { kind: 'member' | 'guest'; id: string }[];
}

function draftOf(view: BreakoutView): DraftRoom[] {
  return view.rooms.map((r) => ({
    id: r.id,
    name: r.name,
    people: view.people.filter((p) => p.roomId === r.id).map((p) => ({ kind: p.kind, id: p.id })),
  }));
}

export function BreakoutManager({
  view,
  request,
  onView,
}: {
  view: BreakoutView;
  request: CompanyRequest;
  onView: (view: BreakoutView) => void;
}) {
  const [draft, setDraft] = useState<DraftRoom[] | null>(null);
  const [count, setCount] = useState(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [text, setText] = useState('');
  const [textKey, setTextKey] = useState(() => businessKey());
  const base = breakoutPaths.base(view.meetingId, view.occurrenceId);
  const open = view.state === 'open';
  const rooms = draft ?? draftOf(view);

  async function post(action: string, body: unknown) {
    const raw = await request<unknown>(base + (action ? `/${action}` : ''), body, 'POST');
    const next = parseBreakouts(raw);
    if (next) onView(next);
    return { next: next ?? view, raw: raw as { stayed?: { id: string; reason: string }[] } };
  }
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (e) {
      setError(breakoutFailure(e, 'The change could not be saved. Retry.'));
      try {
        const fresh = parseBreakouts(await request<unknown>(base, undefined, 'GET'));
        if (fresh) onView(fresh);
      } catch {
        // The error above already says the request failed.
      }
    } finally {
      setBusy(false);
    }
  }
  async function savePlan() {
    if (!draft) return view;
    const { next } = await post('', planRequest(view, draft));
    setDraft(null);
    return next;
  }
  const openRooms = () =>
    run(async () => {
      const saved = await savePlan();
      const { raw } = await post('open', { expectedVersion: saved.version });
      const stayed = (raw.stayed ?? []).map((s) => view.people.find((p) => p.id === s.id)?.name).filter(Boolean);
      if (stayed.length) setNotice(`Still in the main room: ${stayed.join(', ')}. Their app cannot join breakout rooms, or they left the meeting.`);
    });
  const assign = (person: BreakoutPerson, index: number) =>
    setDraft(
      rooms.map((room, i) => {
        const others = room.people.filter((p) => p.id !== person.id);
        return { ...room, people: i === index ? [...others, { kind: person.kind, id: person.id }] : others };
      }),
    );

  const label = (p: BreakoutPerson) => p.name + (p.kind === 'guest' ? ' (guest)' : '');
  return (
    <section className="breakout-manager" aria-label="Breakout rooms">
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {open ? (
        <>
          <BreakoutCountdown view={view} />
          <ul className="breakout-people" aria-label="Where people are">
            {view.people.map((p) => (
              <li key={p.kind + p.id}>
                <label>
                  <span>
                    {label(p)}
                    {!p.supported && <span className="connect-hint"> · their app stays in the main room</span>}
                  </span>
                  <select
                    value={p.inRoom ? p.roomId : ''}
                    disabled={busy || !p.supported}
                    onChange={(e) => void run(async () => void (await post('move', { kind: p.kind, id: p.id, roomId: e.target.value, generation: p.generation })))}
                  >
                    <option value="">Main room</option>
                    {view.rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            ))}
          </ul>
          <form
            className="breakout-announce"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await post('announce', { generation: view.generation, retryKey: textKey, text: text.trim() });
                setText('');
                setTextKey(businessKey());
                setNotice('Announcement sent to every room.');
              });
            }}
          >
            <label>
              Announcement to every room
              <textarea
                value={text}
                maxLength={MAX_BREAKOUT_ANNOUNCEMENT}
                rows={2}
                onChange={(e) => {
                  setText(e.target.value);
                  setTextKey(businessKey());
                }}
              />
            </label>
            <Button type="submit" className="button button-secondary" disabled={busy || !text.trim()}>
              Send to all rooms
            </Button>
          </form>
          <div className="meeting-guests-actions" aria-label="Close the rooms">
            {BREAKOUT_COUNTDOWNS.map((seconds) => (
              <Button
                key={seconds}
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                disabled={busy}
                onClick={() => void run(async () => void (await post('close', { generation: view.generation, ...(seconds ? { afterSeconds: seconds } : {}) })))}
              >
                {seconds ? `Close in ${seconds / 60} min` : 'Close rooms now'}
              </Button>
            ))}
            {view.closesAt && (
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                disabled={busy}
                onClick={() => void run(async () => void (await post('close', { generation: view.generation, cancel: true })))}
              >
                Keep rooms open
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="breakout-split">
            <label>
              Rooms{' '}
              <input
                type="number"
                min={1}
                max={MAX_BREAKOUT_ROOMS}
                value={count}
                onChange={(e) => setCount(Math.min(MAX_BREAKOUT_ROOMS, Math.max(1, Math.trunc(Number(e.target.value)) || 1)))}
              />
            </label>
            <Button variant="secondary" size="workspace" className="button button-secondary" disabled={busy} onClick={() => setDraft(splitIntoRooms(view.people, count, view.rooms))}>
              Split people evenly
            </Button>
          </div>
          {rooms.length > 0 && (
            <>
              <ul className="breakout-rooms" aria-label="Rooms">
                {rooms.map((room, i) => (
                  <li key={room.id ?? i}>
                    <input
                      aria-label={`Name of room ${i + 1}`}
                      value={room.name}
                      maxLength={MAX_BREAKOUT_ROOM_NAME}
                      disabled={busy}
                      onChange={(e) => setDraft(rooms.map((r, n) => (n === i ? { ...r, name: e.target.value } : r)))}
                    />
                    <span className="connect-hint">{room.people.length === 1 ? '1 person' : `${room.people.length} people`}</span>
                  </li>
                ))}
              </ul>
              <ul className="breakout-people" aria-label="Who goes where">
                {view.people.map((p) => (
                  <li key={p.kind + p.id}>
                    <label>
                      <span>
                        {label(p)}
                        {!p.supported && <span className="connect-hint"> · their app stays in the main room</span>}
                      </span>
                      <select value={rooms.findIndex((r) => r.people.some((x) => x.id === p.id))} disabled={busy} onChange={(e) => assign(p, Number(e.target.value))}>
                        <option value={-1}>Main room</option>
                        {rooms.map((r, i) => (
                          <option key={r.id ?? i} value={i}>
                            {r.name || `Room ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="meeting-guests-actions">
                <Button className="button button-primary" disabled={busy || !view.callId} onClick={() => void openRooms()}>
                  Open rooms
                </Button>
                <Button variant="secondary" size="workspace" className="button button-secondary" disabled={busy || !draft} onClick={() => void run(async () => void (await savePlan()))}>
                  Save plan
                </Button>
              </div>
              {!view.callId && <p className="connect-hint">Start the meeting's call to open the rooms.</p>}
            </>
          )}
        </>
      )}
    </section>
  );
}

/** The rooms of one meeting occurrence outside the call (calendar), for those who manage it. */
export function MeetingBreakouts({ company, meetingId, occurrenceId }: { company: string; meetingId: string; occurrenceId: string }) {
  const [view, setView] = useState<BreakoutView | null>(null);
  const request = useCallback<CompanyRequest>((path, body, method = body === undefined ? 'GET' : 'POST') => communicationRequest(company, path, { method, body }), [company]);
  useEffect(() => {
    let alive = true;
    const load = () =>
      request<unknown>(breakoutPaths.base(meetingId, occurrenceId)).then(
        (raw) => alive && setView(parseBreakouts(raw)),
        () => undefined, // Kept as it is; the next read retries.
      );
    void load();
    const timer = window.setInterval(() => void load(), BREAKOUT_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [request, meetingId, occurrenceId]);
  if (!view?.canManage) return null;
  return (
    <>
      <h3>Breakout rooms</h3>
      <BreakoutManager view={view} request={request} onView={setView} />
    </>
  );
}
