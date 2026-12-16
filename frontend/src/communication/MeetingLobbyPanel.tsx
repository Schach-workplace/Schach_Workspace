// T038 on web: the lobby of one meeting occurrence (members and guests in
// one list, the server's one admission state machine). Everyone who can read
// the meeting sees who waits and who is in; the host admits, turns away or
// removes people, locks the meeting, and sets the seats and who waits.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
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
  const [capacity, setCapacity] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const next = parseMeetingLobby(await request<unknown>(lobbyPaths.view(company, meetingId, occurrenceId)));
      if (next) setLobby(next);
    } catch (e) {
      setNotice(errorText(e, 'The lobby could not be loaded. Retry.'));
    }
  }, [company, meetingId, occurrenceId]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), pollMs);
    return () => window.clearInterval(timer);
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
      void load();
    }
  }

  const decide = (e: LobbyEntry, action: 'admit' | 'reject' | 'remove') =>
    act(action + e.id, () =>
      request(lobbyPaths.decide(company, meetingId, e.id, action), { method: 'POST', body: { expectedVersion: e.version } }),
    );

  if (!lobby) return <p role="status">{notice || 'Loading the lobby…'}</p>;
  const host = lobby.lobby.canManage;
  const { waiting, inMeeting } = lobbyQueue(lobby.entries);
  const row = (e: LobbyEntry, actions: ReactNode) => (
    <li key={e.id} aria-label={`${lobbyEntryName(e, names)}, ${e.state}`}>
      <span>
        {lobbyEntryName(e, names)}
        {e.guest && <span className="meeting-guest-badge">Guest</span>}
      </span>
      {host && <span className="meeting-guests-actions">{actions}</span>}
    </li>
  );
  return (
    <div className="meeting-lobby">
      {notice && (
        <p className="notice" role="alert">
          {notice}
        </p>
      )}
      <p className="meeting-meta">
        {lobby.lobby.locked ? 'Locked: nobody new can join. ' : ''}
        {seatsText(lobby.lobby)}
      </p>
      <section aria-labelledby="meeting-lobby-waiting">
        <h3 id="meeting-lobby-waiting">Waiting ({waiting.length})</h3>
        {waiting.length === 0 ? (
          <p>Nobody is waiting.</p>
        ) : (
          <ul aria-label="Waiting in the lobby">
            {waiting.map((e) =>
              row(
                e,
                <>
                  <Button className="button button-primary" disabled={!!busy} onClick={() => void decide(e, 'admit')}>
                    Admit
                  </Button>
                  <Button
                    variant="secondary"
                    size="workspace"
                    className="button button-secondary"
                    disabled={!!busy}
                    onClick={() => void decide(e, 'reject')}
                  >
                    Turn away
                  </Button>
                </>,
              ),
            )}
          </ul>
        )}
      </section>
      <section aria-labelledby="meeting-lobby-in">
        <h3 id="meeting-lobby-in">In the meeting ({inMeeting.length})</h3>
        <ul aria-label="In the meeting">
          {inMeeting.map((e) =>
            row(
              e,
              <Button
                variant="secondary"
                size="workspace"
                className="button button-secondary"
                disabled={!!busy}
                onClick={() => void decide(e, 'remove')}
              >
                Remove
              </Button>,
            ),
          )}
        </ul>
      </section>
      {host && (
        <section aria-labelledby="meeting-lobby-settings">
          <h3 id="meeting-lobby-settings">Admission</h3>
          <Button
            className="button button-secondary"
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
          <label>
            <input
              type="checkbox"
              checked={lobby.lobby.lobbyMode === 'everyone'}
              disabled={!!busy}
              onChange={(ev) =>
                void act('mode', () =>
                  request(lobbyPaths.settings(company, meetingId), {
                    method: 'POST',
                    body: { occurrenceId, lobbyMode: ev.target.checked ? 'everyone' : 'guests' },
                  }),
                )
              }
            />{' '}
            Everyone waits in the lobby (not only guests)
          </label>
          <label>
            Seats ({MEETING_CAPACITY_MIN}–{MEETING_CAPACITY_MAX})
            <input
              type="number"
              min={MEETING_CAPACITY_MIN}
              max={MEETING_CAPACITY_MAX}
              value={capacity || String(lobby.lobby.capacity)}
              onChange={(ev) => setCapacity(ev.target.value)}
            />
          </label>
          <Button
            variant="secondary"
            size="workspace"
            className="button button-secondary"
            disabled={!!busy || !capacity}
            onClick={() => {
              const value = Number(capacity);
              const problem = capacityProblem(value);
              if (problem) {
                setNotice(problem);
                return;
              }
              void act('capacity', async () => {
                await request(lobbyPaths.settings(company, meetingId), { method: 'POST', body: { occurrenceId, capacity: value } });
                setCapacity('');
              });
            }}
          >
            Save seats
          </Button>
        </section>
      )}
    </div>
  );
}
