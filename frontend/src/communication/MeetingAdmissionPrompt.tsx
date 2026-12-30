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
import { useMeetingDecisions } from './useMeetingDecisions';

type Props = { company: string; meetingId: string; occurrenceId: string };

export function MeetingAdmissionPrompt(props: Props) {
  return <AdmissionPrompt key={JSON.stringify([props.company, props.meetingId, props.occurrenceId])} {...props} />;
}

function AdmissionPrompt({ company, meetingId, occurrenceId }: Props) {
  const [waiting, setWaiting] = useState<LobbyEntry[]>([]);
  const [readError, setReadError] = useState(false);
  const decisions = useMeetingDecisions(company, meetingId, occurrenceId);
  const errors = decisions.errors;
  const reading = useRef<AbortController | null>(null);
  const active = useRef(false);
  const load = useCallback(async (force = false) => {
    if (!active.current || (reading.current && !force)) return;
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    try {
      const view = parseMeetingLobby(await request(lobbyPaths.view(company, meetingId, occurrenceId), { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) }));
      if (controller.signal.aborted) return;
      setReadError(!view);
      setWaiting(view?.lobby.canManage && view.lobby.occurrenceId === occurrenceId
        ? view.entries.filter((entry) => entry.state === 'waiting')
        : []);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && [401, 403, 404, 410].includes(error.status)) setWaiting([]);
      else setReadError(true);
    } finally {
      if (reading.current === controller) reading.current = null;
    }
  }, [company, meetingId, occurrenceId]);

  useEffect(() => {
    active.current = true;
    void load();
    const timer = window.setInterval(() => void load(), MEETING_LOBBY_POLL_MS);
    return () => {
      active.current = false;
      window.clearInterval(timer);
      reading.current?.abort();
      reading.current = null;
    };
  }, [load]);

  async function decide(entry: LobbyEntry, action: 'admit' | 'reject') {
    await decisions.run(entry.id, async () => {
      try {
        await request(lobbyPaths.decide(company, meetingId, entry.id, action), {
          method: 'POST',
          body: { expectedVersion: entry.version },
          signal: AbortSignal.timeout(15_000),
        });
        reading.current?.abort();
        setWaiting((before) => before.filter((item) => item.id !== entry.id || item.version !== entry.version));
      } catch (error) {
        const text = error instanceof ApiError
          ? lobbyErrorText(error.code, error.message)
          : 'The lobby decision could not be confirmed. Check the request and try again.';
        throw new Error(text);
      } finally {
        await load(true);
      }
    });
  }

  const unresolved = Object.keys(errors).length;
  if (!waiting.length && !decisions.pending.size && !unresolved) return null;
  return (
    <section className="meeting-admission-prompt" aria-label="Meeting admission">
      <p role="status">
        <BellRing size={17} aria-hidden="true" />
        {waiting.length === 1 ? '1 person is waiting to join' : `${waiting.length} people are waiting to join`}
        {decisions.pending.size > 0 && ` · ${decisions.pending.size} decisions saving`}
        {unresolved > 0 && ' · Check recent decisions'}
      </p>
      {(readError || unresolved > 0) && <Button variant="outline" onClick={() => void load(true)}>Refresh waiting room</Button>}
      <ul aria-label="Waiting to join" tabIndex={0}>
        {waiting.map((entry) => (
          <li key={entry.id}>
            <strong>
              {entry.displayName || (entry.guest ? 'Guest' : 'Member')}{' '}
              <small>{[entry.guest ? 'Guest' : 'Member', entry.company, entry.requestedAt && new Date(entry.requestedAt).toLocaleTimeString()].filter(Boolean).join(' · ')}</small>
              {errors[entry.id] && <small role="alert">{errors[entry.id]}</small>}
            </strong>
            <div>
              <Button type="button" variant="outline" disabled={readError || decisions.pending.has(entry.id)} onClick={() => void decide(entry, 'reject')}>
                Reject
              </Button>
              <Button type="button" variant="default" disabled={readError || decisions.pending.has(entry.id)} onClick={() => void decide(entry, 'admit')}>
                Approve
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
