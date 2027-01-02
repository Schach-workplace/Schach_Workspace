// The minutes of one meeting, opened from the update "Minutes are ready". A press on the update shows what was written
// at once. A meeting with several parts first asks for the part. Everything is read from the server again.
import { useEffect, useState } from 'react';
import { Modal } from '../components/UI';
import { ApiError, request } from '../data/api';
import { Button } from '@/components/ui/button';
import { meetingPaths, parseMeeting } from '../../../shared/communication/meetings';
import { MinutesOfCall } from './MeetingMinutes';
import MeetingRecap, { type RecapPerson } from './MeetingRecap';

interface Found {
  title: string;
  calls: string[];
}

export default function MinutesOfMeeting({ company, meetingId, occurrenceId, people, onClose }: {
  company: string;
  meetingId: string;
  occurrenceId: string;
  people: readonly RecapPerson[];
  onClose: () => void;
}) {
  const [found, setFound] = useState<Found | null>(null);
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState('');
  useEffect(() => {
    let alive = true;
    setProblem('');
    request<unknown>(meetingPaths.one(company, meetingId)).then(
      (answer) => {
        const meeting = parseMeeting(answer);
        const calls = meeting?.occurrences.find(({ id }) => id === occurrenceId)?.callIds ?? [];
        if (!alive) return;
        if (meeting && calls.length) setFound({ title: meeting.title, calls });
        else setProblem('There are no minutes here for you any more.');
      },
      (e) => {
        if (!alive) return;
        const gone = e instanceof ApiError && [403, 404].includes(e.status);
        setProblem(gone ? 'There are no minutes here for you any more.' : 'The minutes could not be loaded. Try again.');
      },
    );
    return () => {
      alive = false;
    };
  }, [company, meetingId, occurrenceId, attempt]);
  const call = chosen || (found?.calls.length === 1 ? found.calls[0] : '');
  if (found && call) {
    return <MeetingRecap key={call} company={company} call={call} occurrenceId={occurrenceId} ofMeeting title={found.title} people={people} onClose={chosen ? () => setChosen('') : onClose} />;
  }
  return (
    <Modal open onClose={onClose} title={found?.title ?? 'Minutes'} description={found ? 'This meeting had several parts. Choose one.' : undefined}>
      <div className="meeting-form">
        {!found && !problem && <p role="status">Opening the minutes…</p>}
        {!!problem && (
          <>
            <p role="alert">{problem}</p>
            <div><Button className="button button-secondary" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></div>
          </>
        )}
        {found?.calls.map((id, index) => (
          <MinutesOfCall key={id} company={company} call={id} occurrenceId={occurrenceId} part={index + 1} disabled={false} onOpen={() => setChosen(id)} />
        ))}
      </div>
    </Modal>
  );
}
