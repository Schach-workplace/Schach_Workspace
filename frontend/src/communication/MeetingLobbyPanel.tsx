// T038 on web: the lobby of one meeting occurrence (members and guests in
// one list, the server's one admission state machine). Everyone who can read
// the meeting sees who waits and who is in; the host admits, turns away or
// removes people, locks the meeting, and sets the seats and who waits.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ApiError, request } from '../data/api';
import {
  MEETING_CAPACITY_MAX,
  MEETING_CAPACITY_MIN,
  capacityProblem,
  lobbyEntryName,
  lobbyErrorText,
  lobbyPaths,
  lobbyQueue,
  parseMeetingLobby,
  seatsText,
  type LobbyEntry,
  type MeetingLobby,
} from '../../../shared/communication/meetingLobby';
import './MeetingAccess.css';
import { useMeetingDecisions } from './useMeetingDecisions';

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? lobbyErrorText(e.code, e.message || fallback) : fallback;
}

export function MeetingLobbyPanel({
  company,
  meetingId,
  occurrenceId,
  names,
  pollMs = 3000,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  names: (userId: string) => string;
  pollMs?: number;
}) {
  const [lobby, setLobby] = useState<MeetingLobby | null>(null);
  const [capacity, setCapacity] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const id = useId();
  const reads = useRef(0);
  const reading = useRef(false);
  const active = useRef(false);
  const decisions = useMeetingDecisions(company, meetingId, occurrenceId);
  const [stale, setStale] = useState(false);
  const rowErrors = decisions.errors;

  const load = useCallback(async (force = false) => {
    if (!active.current || (reading.current && !force)) return;
    const read = ++reads.current;
    reading.current = true;
    try {
      const next = parseMeetingLobby(
        await request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId), { signal: AbortSignal.timeout(15_000) }),
      );
      if (read !== reads.current) return;
      if (next && next.lobby.occurrenceId === occurrenceId) {
        setLobby(next);
        setStale(false);
      } else {
        setLobby(null);
      }
    } catch (e) {
      if (read !== reads.current) return;
      setStale(true);
      if (e instanceof ApiError && [401, 403, 404].includes(e.status)) setLobby(null);
      setNotice(errorText(e, 'The lobby could not be loaded. Retry.'));
    } finally {
      if (read === reads.current) reading.current = false;
    }
  }, [company, meetingId, occurrenceId]);
  useEffect(() => {
    active.current = true;
    void load();
    const timer = window.setInterval(() => void load(), pollMs);
    return () => {
      active.current = false;
      reads.current++;
      reading.current = false;
      window.clearInterval(timer);
    };
  }, [load, pollMs]);

  async function act(key: string, run: () => Promise<unknown>) {
    setBusy(key);
    setNotice('');
    try {
      await run();
    } catch (e) {
      setNotice(errorText(e, 'The change could not be saved. Retry.'));
    } finally {
      setBusy('');
      void load(true);
    }
  }

  const decide = (entry: LobbyEntry, action: 'admit' | 'reject' | 'remove') =>
    decisions.run(entry.id, async () => {
      try {
        await request(lobbyPaths.decide(company, meetingId, entry.id, action), {
          method: 'POST',
          body: { expectedVersion: entry.version },
          signal: AbortSignal.timeout(15_000),
        });
        reads.current++;
        setLobby((before) => before && { ...before, entries: before.entries.filter((item) => item.id !== entry.id || item.version !== entry.version) });
      } catch (error) {
        throw new Error(errorText(error, 'The decision could not be confirmed. Try again.'));
      } finally {
        await load(true);
      }
    });

  if (!lobby || lobby.lobby.occurrenceId !== occurrenceId) {
    return notice ? (
      <Alert variant="destructive">
        <AlertDescription>{notice}</AlertDescription>
      </Alert>
    ) : (
      <p role="status">Loading the lobby…</p>
    );
  }
  const host = lobby.lobby.canManage && !stale;
  const maxCapacity = lobby.lobby.maxCapacity ?? MEETING_CAPACITY_MAX;
  const { waiting, inMeeting } = lobbyQueue(lobby.entries);
  const row = (e: LobbyEntry, actions: ReactNode) => (
    <li
      className="meeting-access-row"
      key={e.id}
      aria-label={`${lobbyEntryName(e, names)}, ${e.state}`}
    >
      <div className="meeting-access-name">
        <strong>{e.guest ? e.displayName || 'Guest' : lobbyEntryName(e, names)}</strong>
        {e.guest && <Badge variant="secondary">Guest</Badge>}
        {e.company && <small>{e.company}</small>}
        {e.requestedAt && <small>{new Date(e.requestedAt).toLocaleTimeString()}</small>}
        {rowErrors[e.id] && <small role="alert">{rowErrors[e.id]}</small>}
      </div>
      {host && <div className="meeting-guests-actions">{actions}</div>}
    </li>
  );
  return (
    <div className="meeting-lobby">
      {notice && (
        <Alert variant="destructive">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}
      <div className="meeting-lobby-summary">
        <div className="meeting-access-detail">
          <p>{seatsText(lobby.lobby)}</p>
          {lobby.lobby.locked && (
            <small>New participants can enter once the meeting is unlocked.</small>
          )}
        </div>
        <Badge variant={lobby.lobby.locked ? 'destructive' : 'secondary'}>
          {lobby.lobby.locked ? 'Locked' : 'Open'}
        </Badge>
      </div>
      <div className="meeting-lobby-queues">
        <section className="meeting-access-section" aria-labelledby="meeting-lobby-waiting">
          <h3 id="meeting-lobby-waiting">Waiting ({waiting.length})</h3>
          {waiting.length === 0 ? (
            <p className="meeting-access-empty">Nobody is waiting.</p>
          ) : (
            <ul aria-label="Waiting in the lobby">
              {waiting.map((e) =>
                row(
                  e,
                  <>
                    <Button
                      variant="default"
                      disabled={decisions.pending.has(e.id)}
                      onClick={() => void decide(e, 'admit')}
                    >
                      Approve
                    </Button>
                    <Button
                      variant="outline"
                      disabled={decisions.pending.has(e.id)}
                      onClick={() => void decide(e, 'reject')}
                    >
                      Reject
                    </Button>
                  </>,
                ),
              )}
            </ul>
          )}
        </section>
        <section className="meeting-access-section" aria-labelledby="meeting-lobby-in">
          <h3 id="meeting-lobby-in">Approved to join ({inMeeting.length})</h3>
          {inMeeting.length === 0 ? (
            <p className="meeting-access-empty">Nobody has been approved yet.</p>
          ) : (
            <ul aria-label="Approved to join">
              {inMeeting.map((e) =>
                row(
                  e,
                  <Button
                    variant="outline"
                    disabled={decisions.pending.has(e.id)}
                    onClick={() => void decide(e, 'remove')}
                  >
                    Remove
                  </Button>,
                ),
              )}
            </ul>
          )}
        </section>
      </div>
      {host && (
        <section
          className="meeting-access-section meeting-lobby-admission"
          aria-labelledby="meeting-lobby-settings"
        >
          <div className="meeting-lobby-summary">
            <h3 id="meeting-lobby-settings">Admission settings</h3>
            <Button
              variant="outline"
              disabled={!!busy}
              onClick={() =>
                void act('lock', () =>
                  request(lobbyPaths.lock(company, meetingId), {
                    method: 'POST',
                    body: { occurrenceId, locked: !lobby.lobby.locked },
                  }),
                )
              }
            >
              {lobby.lobby.locked ? 'Unlock meeting' : 'Lock meeting'}
            </Button>
          </div>
          <Field orientation="horizontal">
            <Checkbox
              id={id + '-mode'}
              checked={lobby.lobby.lobbyMode === 'everyone'}
              disabled={!!busy}
              onCheckedChange={(checked) =>
                void act('mode', () =>
                  request(lobbyPaths.settings(company, meetingId), {
                    method: 'POST',
                    body: { occurrenceId, lobbyMode: checked ? 'everyone' : 'guests' },
                  }),
                )
              }
            />
            <FieldLabel htmlFor={id + '-mode'}>Everyone waits in the lobby</FieldLabel>
          </Field>
          <FieldDescription>Guests always wait for admission.</FieldDescription>
          <FieldGroup
            as="form"
            noValidate
            className="meeting-lobby-capacity"
            onSubmit={(event) => {
              event.preventDefault();
              if (busy || capacity === null) return;
              const value = Number(capacity);
              const problem = capacityProblem(value, maxCapacity);
              if (problem) {
                setNotice(problem);
                return;
              }
              void act('capacity', async () => {
                await request(lobbyPaths.settings(company, meetingId), {
                  method: 'POST',
                  body: { occurrenceId, capacity: value },
                });
                setCapacity(null);
              });
            }}
          >
            <Field>
              <FieldLabel htmlFor={id + '-seats'}>
                Seats ({MEETING_CAPACITY_MIN}–{maxCapacity})
              </FieldLabel>
              <Input
                id={id + '-seats'}
                type="number"
                min={MEETING_CAPACITY_MIN}
                max={maxCapacity}
                value={capacity ?? String(lobby.lobby.capacity)}
                onChange={(ev) => setCapacity(ev.target.value)}
              />
            </Field>
            <Button type="submit" variant="default" disabled={!!busy || capacity === null}>
              Save seats
            </Button>
          </FieldGroup>
        </section>
      )}
    </div>
  );
}
