// T045: the room's caption transcripts the viewer may read (the host and the
// people who agreed and joined), with corrections, withdrawal and deletion.
// Nothing is cached: the server re-checks access on every read.
import { Button } from '@/components/ui/button';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Modal } from '../components/UI';
import { recordingDaysLeft } from '../../../shared/communication/callRecording';
import {
  captionErrorText,
  captionTime,
  type CaptionApi,
  type CaptionSettings,
  type TranscriptLine,
  type TranscriptView,
} from '../../../shared/communication/callCaptions';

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
        <p className="connect-hint">Hidden: this person withdrew their consent.</p>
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

function Transcript({ id, api, revision, onClose, onChanged }: { id: string; api: CaptionApi; revision: number; onClose: () => void; onChanged: () => void }) {
  const [view, setView] = useState<TranscriptView | null>(null);
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<'' | 'delete' | 'withdraw'>('');
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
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
  async function act(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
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
      title="Call transcript"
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
            Written by speech recognition, so it can be wrong. Private to the host and the people who agreed to captions.{' '}
            {expiryText(view)}.{!view.complete && ' The last words are still being written.'}
            {view.gaps > 0 && ' Some speech could not be captioned and is missing here.'}
          </p>
          {lines.length ? (
            <ol className="connect-transcript" aria-label="Transcript">
              {lines.map((line) => (
                <Line key={line.segmentId} line={line} onCorrect={correct} />
              ))}
            </ol>
          ) : (
            <p>Nothing was captioned.</p>
          )}
          <div className="connect-recording-actions">
            {confirm ? (
              <>
                <span role="status">
                  {confirm === 'delete'
                    ? 'Delete this transcript for everyone?'
                    : 'Withdraw? Your text is hidden from everyone for good, and you can no longer read this transcript.'}
                </span>
                <Button className="button button-secondary" disabled={busy} onClick={() => setConfirm('')}>
                  Keep
                </Button>
                <Button
                  className="button button-secondary connect-danger"
                  disabled={busy}
                  onClick={() => void act(() => (confirm === 'delete' ? api.remove(id) : api.decide(view.callId, id, 'declined')))}
                >
                  {confirm === 'delete' ? 'Delete permanently' : 'Withdraw consent'}
                </Button>
              </>
            ) : (
              <>
                {view.canWithdraw && (
                  <Button className="button button-secondary" onClick={() => setConfirm('withdraw')}>
                    Withdraw my consent
                  </Button>
                )}
                {view.canDelete && (
                  <Button className="button button-secondary connect-danger" onClick={() => setConfirm('delete')}>
                    Delete transcript
                  </Button>
                )}
              </>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

/** The company administrator's captions switch; nobody else sees it (403). */
function CompanySwitch({ api }: { api: CaptionApi }) {
  const [settings, setSettings] = useState<CaptionSettings | null>(null);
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
  if (!settings?.configured) return null;
  return (
    <label className="connect-caption-announce">
      <input
        type="checkbox"
        checked={settings.enabled}
        disabled={busy}
        onChange={(event) => {
          setBusy(true);
          setError('');
          api
            .saveSettings(event.target.checked)
            .then(setSettings, (e) => setError(captionErrorText(e)))
            .finally(() => setBusy(false));
        }}
      />
      Allow live captions in this company
      {!!error && (
        <span role="alert" className="connect-error">
          {error}
        </span>
      )}
    </label>
  );
}

export default function CallTranscripts({ conversation, api, revision = 0 }: { conversation: string; api: CaptionApi; revision?: number }) {
  const [rows, setRows] = useState<TranscriptView[]>([]);
  const [open, setOpen] = useState('');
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
  return (
    <div className="connect-call-recordings">
      <CompanySwitch api={api} />
      {!!rows.length && (
        <ul aria-label="Call transcripts" className="connect-call-history">
          {rows.map((view) => (
            <li key={view.id}>
              <span>
                Transcript from {when(view)}
                <span className="connect-hint"> · {expiryText(view)}</span>
              </span>
              <Button
                className="button button-secondary button-small"
                aria-label={`Open transcript from ${when(view)}`}
                onClick={() => setOpen(view.id)}
              >
                Open
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!!open && <Transcript id={open} api={api} revision={revision} onClose={() => setOpen('')} onChanged={() => void load()} />}
    </div>
  );
}
