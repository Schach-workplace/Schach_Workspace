import { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ApiError, request } from '../data/api';
import {
  MEETING_LOBBY_POLL_MS,
  lobbyErrorText,
  lobbyPaths,
  parseMeetingLobby,
  type LobbyEntry,
} from '../../../shared/communication/meetingLobby';

export function MeetingAdmissionPrompt({
  company,
  meetingId,
  occurrenceId,
}: {
  company: string;
  meetingId: string;
  occurrenceId: string;
}) {
  const [waiting, setWaiting] = useState<LobbyEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reading = useRef<AbortController | null>(null);
  const deciding = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (reading.current || deciding.current) return;
    const controller = new AbortController();
    reading.current = controller;
    try {
      const view = parseMeetingLobby(
        await request(lobbyPaths.view(company, meetingId, occurrenceId), {
          signal: controller.signal,
        }),
      );
      if (!controller.signal.aborted) {
        setWaiting(
          view?.lobby.canManage
            ? view.entries.filter((entry) => entry.state === 'waiting')
            : [],
        );
      }
    } catch (error) {
      if (
        !controller.signal.aborted &&
        error instanceof ApiError &&
        [401, 403, 404, 410].includes(error.status)
      ) {
        setWaiting([]);
      }
    } finally {
      if (reading.current === controller) reading.current = null;
    }
  }, [company, meetingId, occurrenceId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), MEETING_LOBBY_POLL_MS);
    return () => {
      window.clearInterval(timer);
      reading.current?.abort();
      deciding.current?.abort();
      reading.current = null;
      deciding.current = null;
    };
  }, [load]);

  async function decide(entry: LobbyEntry, action: 'admit' | 'reject') {
    if (deciding.current) return;
    reading.current?.abort();
    reading.current = null;
    const controller = new AbortController();
    deciding.current = controller;
    setBusy(true);
    setError('');
    try {
      await request(lobbyPaths.decide(company, meetingId, entry.id, action), {
        method: 'POST',
        body: { expectedVersion: entry.version },
        signal: controller.signal,
      });
      if (!controller.signal.aborted)
        setWaiting((entries) => entries.filter((item) => item.id !== entry.id));
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(
          err instanceof ApiError
            ? lobbyErrorText(err.code, err.message)
            : 'The lobby decision could not be saved. Try again.',
        );
      }
    } finally {
      if (deciding.current === controller) {
        deciding.current = null;
        setBusy(false);
        void load();
      }
    }
  }

  if (!waiting.length) return null;
  return (
    <section className="meeting-admission-prompt" aria-label="Meeting admission">
      <h3 role="status">
        <BellRing size={17} aria-hidden="true" />
        {waiting.length === 1
          ? 'A participant is waiting in the lobby'
          : `${waiting.length} participants are waiting in the lobby`}
      </h3>
      <ul>
        {waiting.map((entry) => (
          <li key={entry.id}>
            <strong>{entry.displayName || (entry.guest ? 'Guest' : 'Member')} <small>({entry.guest ? 'Guest' : 'Member'})</small></strong>
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void decide(entry, 'reject')}
              >
                Turn away
              </Button>
              <Button
                type="button"
                variant="default"
                disabled={busy}
                onClick={() => void decide(entry, 'admit')}
              >
                Admit
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
