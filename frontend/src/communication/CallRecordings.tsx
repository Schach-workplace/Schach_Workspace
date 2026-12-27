// T044: the call recordings the viewer may see, of one room or (for company
// admins) of the whole company. Media plays only through the authorized play
// route.
import { Button } from '@/components/ui/button';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  RECORDING_AUDIENCE_TEXT,
  RECORDING_KEPT_TEXT,
  recordingDaysLeft,
  recordingKeptText,
  recordingLengthText,
  recordingStateLabel,
  type CallRecordingView,
} from '../../../shared/communication/callRecording';
import { recordingApi, recordingErrorText, type RecordingApi } from './callRecordingClient';
import { businessAttemptGeneration } from '../../../shared/business/attempts';
import type { RecapPerson } from './MeetingRecap';
import { ConnectModal } from './ConnectModal';

const MeetingRecap = lazy(() => import('./MeetingRecap'));

function when(view: CallRecordingView) {
  const at = view.readyAt || view.startedAt || view.requestedAt;
  const date = at ? new Date(at) : undefined;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : '';
}

function expiry(view: CallRecordingView) {
  const days = recordingDaysLeft(view);
  if (days === null) return '';
  if (days === 0) return 'Deleted automatically today';
  return `Deleted automatically in ${days} ${days === 1 ? 'day' : 'days'}`;
}

interface RecordingListProps {
  /** The room, or null for every recording of the company (admins). */
  conversation: string | null;
  api: RecordingApi;
  occurrenceId?: string;
  revision?: number;
  onRecap?: (callId: string) => void;
}

export default function CallRecordings(props: RecordingListProps) {
  const key = JSON.stringify([businessAttemptGeneration(), props.api.company, props.conversation, props.occurrenceId]);
  return <RecordingList key={key} {...props} />;
}

function RecordingList({
  conversation,
  api,
  occurrenceId,
  revision = 0,
  onRecap,
}: RecordingListProps) {
  const [rows, setRows] = useState<CallRecordingView[]>([]);
  const [nextCursor, setNextCursor] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [retryCursor, setRetryCursor] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const sequence = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      sequence.current++;
    };
  }, []);
  async function load(cursor = '') {
    const current = ++sequence.current;
    const generation = businessAttemptGeneration();
    const valid = () => alive.current && current === sequence.current && generation === businessAttemptGeneration();
    setLoading(true);
    setLoadError('');
    setUnavailable(false);
    try {
      const next = await api.listPage(conversation, cursor, occurrenceId);
      if (!valid()) return;
      setRows((previous) => cursor ? [...previous, ...next.recordings.filter((row) => !previous.some((old) => old.id === row.id))] : next.recordings);
      setNextCursor(next.nextCursor);
    } catch (e) {
      if (!valid()) return;
      const status = (e as { status?: number } | null)?.status;
      if (status === 401 || status === 403 || status === 404) {
        setRows([]);
        setNextCursor('');
        setConfirm('');
        setUnavailable(true);
      } else {
        setLoadError(`Could not load recordings: ${recordingErrorText(e)}`);
        setRetryCursor(cursor);
      }
    } finally {
      if (valid()) setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [api, conversation, revision]);
  async function remove(view: CallRecordingView) {
    if (busy) return;
    setBusy(true);
    setError('');
    const generation = businessAttemptGeneration();
    const valid = () => alive.current && generation === businessAttemptGeneration();
    try {
      await api.remove(view.id);
      if (valid()) setConfirm('');
    } catch (e) {
      if (valid()) setError(recordingErrorText(e));
    } finally {
      if (valid()) {
        setBusy(false);
        await load();
      }
    }
  }
  const explicit = conversation === null || !!occurrenceId;
  if (!explicit && !rows.length && !error && !loadError) return null;
  const company = conversation === null;
  const Container = explicit ? 'section' : 'div';
  return (
    <Container
      className={explicit ? 'panel calendar-recordings connect-call-recordings' : 'connect-call-recordings'}
      aria-label={explicit ? 'Recordings and recaps' : undefined}
    >
      {explicit && <h3>Recordings and recaps</h3>}
      {loading && <p role="status" className="connect-hint">Loading recordings…</p>}
      {!loading && unavailable && <p role="status">Recordings are unavailable or your access has ended.</p>}
      {!loading && !unavailable && !loadError && !rows.length && <p role="status" className="connect-hint">No recordings are available.</p>}
      {loadError && <div role="alert" className="connect-error">
        <p>{loadError}{rows.length ? ' Showing the last loaded results.' : ''}</p>
        <Button variant="outline" disabled={loading} onClick={() => void load(retryCursor)}>Retry</Button>
      </div>}
      {!!rows.length && <p className="connect-hint">{RECORDING_AUDIENCE_TEXT} {RECORDING_KEPT_TEXT}</p>}
      {!!rows.length && (
        <ul aria-label={conversation === null ? 'All call recordings' : 'Call recordings'} className="connect-call-history">
          {rows.map((view) => {
            const time = when(view);
            const label = recordingStateLabel(view.state) ?? view.state;
            const place = view.meetingTitle || view.roomTitle || (conversation === null ? 'Direct call' : '');
            const name = `Recording${place ? ` of ${place}` : ''}${time ? ` from ${time}` : ''}`;
            const notes = [
              recordingLengthText(view),
              recordingKeptText(view),
              view.access === 'admin' && view.canPlay ? 'Company admin access' : '',
            ].filter(Boolean);
            const left = expiry(view);
            const video = (view.mimeType ?? '').startsWith('video/');
            return (
              <li key={view.id}>
                <div className="call-recording-info">
                  <span className="call-recording-summary">
                    <span>{name}</span>
                    {!company && ' · '}
                    <span className="call-recording-state" data-state={view.state}>{label}</span>
                  </span>
                  {!!(notes.length || left) && (
                    <span className="call-recording-meta connect-hint">
                      {!company && ' · '}{[...notes, left].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </div>
                {view.canPlay &&
                  (video ? (
                    <video controls preload="none" src={api.playURL(view.id)} aria-label={`Play ${name}`} />
                  ) : (
                    <audio controls preload="none" src={api.playURL(view.id)} aria-label={`Play ${name}`} />
                  ))}
                {view.canPlay && (
                  <a className="button button-secondary button-small" href={api.downloadURL(view.id)} download aria-label={`Download: ${name}`}>
                    Download
                  </a>
                )}
                {onRecap && view.callId && (
                  <Button
                    className="button button-secondary button-small"
                    aria-label={`Meeting recaps: ${name}`}
                    onClick={() => onRecap(view.callId)}
                  >
                    Recaps
                  </Button>
                )}
                {view.canDelete &&
                  (confirm === view.id ? (
                    <span className="connect-call-recording-delete">
                      <Button
                        className="button button-secondary button-small connect-danger"
                        disabled={busy}
                        aria-label={`Delete permanently: ${name}`}
                        onClick={() => void remove(view)}
                      >
                        Delete permanently
                      </Button>
                      <Button
                        className="button button-secondary button-small"
                        disabled={busy}
                        onClick={() => setConfirm('')}
                      >
                        Keep
                      </Button>
                    </span>
                  ) : (
                    <Button
                      className="button button-secondary button-small"
                      disabled={busy}
                      aria-label={`Delete recording: ${name}`}
                      onClick={() => setConfirm(view.id)}
                    >
                      Delete
                    </Button>
                  ))}
              </li>
            );
          })}
        </ul>
      )}
      {!!nextCursor && <Button variant="outline" disabled={loading || busy} onClick={() => void load(nextCursor)}>Load more recordings</Button>}
      {!!error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </Container>
  );
}

/** Every recording of the company, for its admins (the server decides).
 * T046: an admin outside a room opens the call's approved recaps from here
 * (read only; every read is audited by the server). */
export function CompanyCallRecordings({ company, people = [], occurrenceId }: { company: string; people?: readonly RecapPerson[]; occurrenceId?: string }) {
  return <RecordingRecaps company={company} conversation={null} occurrenceId={occurrenceId} people={people} />;
}

/** Replay for a particular occurrence, subject to the room and recording ACLs. */
export function OccurrenceCallRecordings({ company, conversationId, occurrenceId, people = [] }: { company: string; conversationId: string; occurrenceId: string; people?: readonly RecapPerson[] }) {
  return <RecordingRecaps company={company} conversation={conversationId} occurrenceId={occurrenceId} people={people} />;
}

/** The recordings of one chat, or of one meeting of it: what a notice about a recording opens. */
export function NoticeRecordings({ company, conversationId, occurrenceId, onClose }: { company: string; conversationId: string; occurrenceId?: string; onClose: () => void }) {
  return (
    <ConnectModal wide title="Recordings" description="Download what you want to keep." onClose={onClose}>
      <RecordingRecaps company={company} conversation={conversationId} occurrenceId={occurrenceId} people={[]} />
    </ConnectModal>
  );
}

function RecordingRecaps({ company, conversation, occurrenceId, people }: { company: string; conversation: string | null; occurrenceId?: string; people: readonly RecapPerson[] }) {
  const api = useMemo(() => recordingApi(company), [company]);
  const [recapCall, setRecapCall] = useState('');
  return (
    <>
      <CallRecordings conversation={conversation} occurrenceId={occurrenceId} api={api} onRecap={setRecapCall} />
      {recapCall && (
        <Suspense fallback={null}>
          <MeetingRecap key={recapCall} company={company} call={recapCall} people={people} onClose={() => setRecapCall('')} />
        </Suspense>
      )}
    </>
  );
}
