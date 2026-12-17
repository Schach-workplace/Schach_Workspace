// T044: the call recordings the viewer may see, of one room or (for company
// admins) of the whole company. Media plays only through the authorized play
// route.
import { Button } from '@/components/ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  RECORDING_AUDIENCE_TEXT,
  recordingDaysLeft,
  recordingKeptText,
  recordingLengthText,
  recordingStateLabel,
  type CallRecordingView,
} from '../../../shared/communication/callRecording';
import { recordingApi, recordingErrorText, type RecordingApi } from './callRecordingClient';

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

export default function CallRecordings({
  conversation,
  api,
  revision = 0,
}: {
  /** The room, or null for every recording of the company (admins). */
  conversation: string | null;
  api: RecordingApi;
  /** Bumped on call events: refetch. */
  revision?: number;
}) {
  const [rows, setRows] = useState<CallRecordingView[]>([]);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const sequence = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function load() {
    const current = ++sequence.current;
    try {
      const next = await (conversation === null ? api.listCompany() : api.list(conversation));
      if (alive.current && current === sequence.current) setRows(next);
    } catch {
      // A server without recordings (404) or a transient failure: show
      // nothing new rather than an error in the call strip.
    }
  }
  useEffect(() => {
    void load();
  }, [api, conversation, revision]);
  async function remove(view: CallRecordingView) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.remove(view.id);
      if (alive.current) setConfirm('');
    } catch (e) {
      if (alive.current) setError(recordingErrorText(e));
    } finally {
      if (alive.current) setBusy(false);
      await load();
    }
  }
  if (!rows.length && !error) return null;
  return (
    <div className="connect-call-recordings">
      {!!rows.length && <p className="connect-hint">{RECORDING_AUDIENCE_TEXT}</p>}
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
              view.access === 'admin' ? 'You can play this as a company admin' : '',
            ].filter(Boolean);
            const left = expiry(view);
            const video = (view.mimeType ?? '').startsWith('video/');
            return (
              <li key={view.id}>
                <span>
                  {name} · {label}
                  {notes.map((note) => (
                    <span key={note} className="connect-hint">
                      {' '}
                      · {note}
                    </span>
                  ))}
                  {left && <span className="connect-hint"> · {left}</span>}
                </span>
                {view.canPlay &&
                  (video ? (
                    <video controls preload="none" src={api.playURL(view.id)} aria-label={`Play ${name}`} />
                  ) : (
                    <audio controls preload="none" src={api.playURL(view.id)} aria-label={`Play ${name}`} />
                  ))}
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
      {!!error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** Every recording of the company, for its admins (the server decides). */
export function CompanyCallRecordings({ company }: { company: string }) {
  const api = useMemo(() => recordingApi(company), [company]);
  return <CallRecordings conversation={null} api={api} />;
}
