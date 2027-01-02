// T045: the room's caption transcripts the viewer may read (the host,
// the people in the call and joined, and company admins), with corrections and deletion.
// Nothing is cached: the server re-checks access on every read.
import { Button } from '@/components/ui/button';
import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Modal } from '../components/UI';
import type { RecapPerson } from './MeetingRecap';
import { recordingDaysLeft } from '../../../shared/communication/callRecording';
import {
  captionErrorText,
  captionTime,
  type CaptionApi,
  type CaptionSettings,
  type TranscriptLine,
  type TranscriptView,
} from '../../../shared/communication/callCaptions';

const MeetingRecap = lazy(() => import('./MeetingRecap'));

const when = (view: TranscriptView) => {
  const at = new Date(view.startedAt);
  return Number.isNaN(at.getTime()) ? '' : at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

export function expiryText(view: Pick<TranscriptView, 'expiresAt'>) {
  const days = recordingDaysLeft(view);
  if (days === null) return '';
  return days ? `Deleted automatically in ${days} ${days === 1 ? 'day' : 'days'}` : 'Deleted automatically today';
}

function Line({ line, onCorrect }: { line: TranscriptLine; onCorrect: (line: TranscriptLine, text: string) => Promise<boolean> }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  const close = () => {
    setDraft(null);
    // The keyboard stays where the person was.
    requestAnimationFrame(() => edit.current?.focus());
  };
  async function save() {
    if (busy || !draft?.trim()) return;
    setBusy(true);
    const saved = await onCorrect(line, draft);
    setBusy(false);
    if (saved) close();
  }
  return (
    <li>
      <div className="connect-transcript-head">
        <strong>{line.speakerName}</strong>
        <span className="connect-hint">{captionTime(line.startMs)}</span>
        {line.canCorrect && draft === null && (
          <Button
            ref={edit}
            className="button button-secondary button-small"
            aria-label={`Correct what ${line.speakerName} said at ${captionTime(line.startMs)}`}
            onClick={() => setDraft(line.text)}
          >
            Correct
          </Button>
        )}
      </div>
      {line.consentState === 'withdrawn' ? (
        <p className="connect-hint">Not kept: this person withdrew their consent.</p>
      ) : draft === null ? (
        <p lang={line.language || undefined}>{line.text}</p>
      ) : (
        <div
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              close();
            }
          }}
        >
          <label htmlFor={id}>Corrected text</label>
          <textarea id={id} autoFocus rows={3} maxLength={2000} value={draft} onChange={(event) => setDraft(event.target.value)} />
          <div className="connect-recording-actions">
            <Button className="button button-secondary button-small" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button className="button button-primary button-small" disabled={busy || !draft.trim()} onClick={() => void save()}>
              Save correction
            </Button>
          </div>
        </div>
      )}
      {!!line.originalText && (
        <details className="connect-hint">
          <summary>Corrected{line.editedByName ? ` by ${line.editedByName}` : ''}</summary>
          Captured as: {line.originalText}
        </details>
      )}
    </li>
  );
}

export function Transcript({ id, api, revision, minutes = false, onClose, onChanged }: {
  id: string;
  api: CaptionApi;
  revision: number;
  /** The written record of a meeting: nobody was asked, and everybody who took part may read it. */
  minutes?: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [view, setView] = useState<TranscriptView | null>(null);
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const written = minutes || view?.purpose === 'minutes';
  const load = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const all: TranscriptLine[] = [];
      let transcript: TranscriptView | null = null;
      for (let after = 0; ; ) {
        const page = await api.transcript(id, after);
        if (current !== sequence.current) return;
        transcript = page.transcript;
        all.push(...page.segments);
        if (page.next <= after) break;
        after = page.next;
      }
      setView(transcript);
      setLines(all);
    } catch (e) {
      if (current !== sequence.current) return;
      // Access may have ended: nothing read earlier stays on screen.
      setView(null);
      setLines([]);
      setError(captionErrorText(e));
    }
  }, [api, id]);
  useEffect(() => {
    void load();
    return () => void sequence.current++;
  }, [load, revision]);
  async function remove() {
    setBusy(true);
    setError('');
    try {
      await api.remove(id);
      onChanged();
      onClose();
    } catch (e) {
      setError(captionErrorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function correct(line: TranscriptLine, text: string) {
    setError('');
    try {
      await api.correct(id, line, text);
      await load();
      return true;
    } catch (e) {
      const message = captionErrorText(e);
      await load();
      setError(message);
      return false;
    }
  }
  return (
    <Modal
      open
      wide
      layer={minutes ? 120 : undefined}
      title={written ? 'Written record' : 'Call transcript'}
      description={view ? when(view) : undefined}
      onClose={onClose}
      // Escape in a correction closes the editor, not the transcript.
      onEscapeKeyDown={(event) => {
        if (event.target instanceof HTMLTextAreaElement) event.preventDefault();
      }}
    >
      {!!error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      {view && (
        <>
          <p className="connect-hint">
            {written
              ? 'Written by the computer, so it can be wrong. The people of the company who took part and company admins can read it.'
              : 'Written by speech recognition, so it can be wrong. The host, the people in the call and company admins can read it.'}{' '}
            {expiryText(view) && `${expiryText(view)}.`}{!view.complete && ' The last words are still being written.'}
            {view.adminAccess && ' You read this as a company admin, and that is recorded.'}
            {view.gaps > 0 && (written ? ' Some parts could not be written down and are missing here.' : ' Some speech could not be captioned and is missing here.')}
          </p>
          {lines.length ? (
            <ol className="connect-transcript" aria-label="Transcript">
              {lines.map((line) => (
                <Line key={line.segmentId} line={line} onCorrect={correct} />
              ))}
            </ol>
          ) : (
            <p>{written ? 'Nothing was written down.' : 'Nothing was captioned.'}</p>
          )}
          {view.canDelete && (
            <div className="connect-recording-actions">
              {confirm ? (
                <>
                  <span role="status">{written ? 'Delete this written record for everyone?' : 'Delete this transcript for everyone?'}</span>
                  <Button className="button button-secondary" disabled={busy} onClick={() => setConfirm(false)}>
                    Keep
                  </Button>
                  <Button className="button button-secondary connect-danger" disabled={busy} onClick={() => void remove()}>
                    Delete permanently
                  </Button>
                </>
              ) : (
                <Button className="button button-secondary connect-danger" onClick={() => setConfirm(true)}>
                  {written ? 'Delete written record' : 'Delete transcript'}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

/** The company administrator's switches for captions and minutes, and the list; nobody else sees them (403). */
function CompanyCaptions({ api, revision, onRecap }: { api: CaptionApi; revision: number; onRecap?: (of: TranscriptView) => void }) {
  const [all, setAll] = useState<TranscriptView[] | null>(null);
  const [open, setOpen] = useState('');
  const [settings, setSettings] = useState<CaptionSettings | null>(null);
  const minutesHint = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api.settings().then(
      (next) => alive && setSettings(next),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [api]);
  const list = () =>
    api.companyTranscripts().then(setAll, (e) => {
      setAll(null);
      setError(captionErrorText(e));
    });
  if (!settings) return null;
  const save = (send: Promise<CaptionSettings>) => {
    setBusy(true);
    setError('');
    send
      // One switch never takes the other one away
      .then((next) => setSettings((old) => ({ ...old, ...next })), (e) => setError(captionErrorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <div>
      {settings.configured && (
    <label className="connect-caption-announce">
      <input
        type="checkbox"
        checked={settings.enabled}
        disabled={busy}
        onChange={(event) => save(api.saveSettings(event.target.checked))}
      />
      Allow live captions in this company
    </label>
      )}
      {settings.minutesEnabled !== undefined && (
        <label className="connect-caption-announce">
          <input
            type="checkbox"
            checked={settings.minutesEnabled}
            disabled={busy}
            aria-describedby={minutesHint}
            onChange={(event) => save(api.saveMinutes(event.target.checked))}
          />
          Write minutes of every meeting
          <span id={minutesHint} className="connect-hint">
            {settings.minutesEnabled ? 'Everybody who took part gets them after the meeting' : 'No meeting is written down by itself'}
          </span>
        </label>
      )}
      <Button
        className="button button-secondary button-small"
        aria-expanded={!!all}
        onClick={() => (all ? setAll(null) : void list())}
      >
        All company transcripts
      </Button>
      {all && !all.length && <p className="connect-hint">There are no transcripts.</p>}
      {!!all?.length && <TranscriptRows label="All company transcripts" rows={all} onOpen={setOpen} onRecap={onRecap} />}
      {!!error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      {!!open && (
        <Transcript id={open} api={api} revision={revision} onClose={() => setOpen('')} onChanged={() => void list()} />
      )}
    </div>
  );
}

function TranscriptRows({ label, rows, onOpen, onRecap }: { label: string; rows: TranscriptView[]; onOpen: (id: string) => void; onRecap?: (of: TranscriptView) => void }) {
  return (
    <ul aria-label={label} className="connect-call-history">
      {rows.map((view) => {
        const place = view.meetingTitle || view.roomTitle;
        const minutes = view.purpose === 'minutes';
        const name = `${minutes ? 'written record' : 'transcript'}${place ? ` of ${place}` : ''} from ${when(view)}`;
        return (
          <li key={view.id}>
            <span>
              {name[0].toUpperCase() + name.slice(1)}
              {expiryText(view) && <span className="connect-hint"> · {expiryText(view)}</span>}
            </span>
            <div className="connect-recording-actions">
              <Button className="button button-secondary button-small" aria-label={`Open ${name}`} onClick={() => onOpen(view.id)}>Open</Button>
              {onRecap && view.callId && view.occurrenceId && view.state !== 'expired' && view.state !== 'deleted' && (
                <Button className="button button-secondary button-small" aria-label={`${minutes ? 'Minutes' : 'Meeting recap'}: ${name}`} onClick={() => onRecap(view)}>{minutes ? 'Minutes' : 'Recap'}</Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default function CallTranscripts({ conversation, api, revision = 0, company, people = [] }: { conversation: string; api: CaptionApi; revision?: number; company?: string; people?: readonly RecapPerson[] }) {
  const [rows, setRows] = useState<TranscriptView[]>([]);
  const [open, setOpen] = useState('');
  const [recapOf, setRecapOf] = useState<TranscriptView | null>(null);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const current = ++sequence.current;
    // A server without captions (404) or a failed read shows nothing.
    const next = await api.transcripts(conversation).catch(() => []);
    if (current === sequence.current) setRows(next);
  }, [api, conversation]);
  useEffect(() => {
    void load();
    return () => void sequence.current++;
  }, [load, revision]);
  useEffect(() => { setRecapOf(null); setOpen(''); }, [conversation, company]);
  return (
    <div className="connect-call-recordings">
      <CompanyCaptions api={api} revision={revision} onRecap={company ? setRecapOf : undefined} />
      {!!rows.length && <TranscriptRows label="Call transcripts" rows={rows} onOpen={setOpen} onRecap={company ? setRecapOf : undefined} />}
      {!!open && <Transcript id={open} api={api} revision={revision} onClose={() => setOpen('')} onChanged={() => void load()} />}
      {company && recapOf && (
        <Suspense fallback={<p role="status">Loading meeting recap…</p>}>
          <MeetingRecap key={recapOf.id} company={company} call={recapOf.callId} occurrenceId={recapOf.occurrenceId} people={people} onClose={() => setRecapOf(null)} />
        </Suspense>
      )}
    </div>
  );
}
