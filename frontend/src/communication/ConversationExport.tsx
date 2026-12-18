import { attributedAuthor } from '../../../shared/communication/attribution';
import { useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Modal } from '../components/UI';
import { businessKey } from '../data/businessAttempts';
import { chatMediaBody } from '../../../shared/communication/media';
import {
  EXPORT_SELECTION_LIMIT,
  INDEPENDENT_COPY_CONFIRMATION,
  changedExportSelection,
  exportFingerprint,
  exportRequestBody,
  frozenExportRetryKey,
  recallExportRetryKey,
  rememberExportRetryKey,
  toggleExportSelection,
  type ExportSelection,
  type FrozenRetryKey,
} from '../../../shared/communication/exportSelection';
import type { Message } from './types';
import './ConversationExport.css';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

/**
 * Connect 2.0 T011 (C08): reviewed export of an explicit selection of at most
 * 100 loaded messages, bound to the revisions the user reviewed and retried
 * with one frozen key so the server records exactly one audit.
 */
export default function ConversationExport({
  scope,
  conversation,
  messages,
  names,
  command,
  onClose,
}: {
  /** Company + conversation identity; the frozen retry key is kept per scope. */
  scope: string;
  conversation: { id: string; version: number };
  messages: Message[];
  names: Record<string, string>;
  command: Command;
  onClose: () => void;
}) {
  const loaded = useMemo(() => messages.filter((m) => !m.removed), [messages]);
  const newestFirst = useMemo(() => [...loaded].reverse(), [loaded]);
  const [selection, setSelection] = useState<ExportSelection>({});
  const [purpose, setPurpose] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [frozen, setFrozen] = useState<FrozenRetryKey | null>(() => recallExportRetryKey(scope));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);

  const count = Object.keys(selection).length;
  const full = count >= EXPORT_SELECTION_LIMIT;
  const changed = changedExportSelection(selection, loaded);
  const fingerprint = exportFingerprint(selection, purpose);
  const retrying = frozen?.fingerprint === fingerprint;
  const ready = count > 0 && !!purpose.trim() && acknowledged && changed.length === 0 && !busy;

  function choose(message: Message, checked: boolean) {
    setSelection((current) => toggleExportSelection(current, message, checked).selection);
  }

  function selectNewest() {
    setSelection((current) => {
      let next = current;
      for (const message of newestFirst) {
        const result = toggleExportSelection(next, message, true);
        if (result.limited) break;
        next = result.selection;
      }
      return next;
    });
  }

  async function submit() {
    if (!ready || active.current) return;
    active.current = true;
    const key = frozenExportRetryKey(recallExportRetryKey(scope) ?? frozen, fingerprint, businessKey);
    rememberExportRetryKey(scope, key);
    setFrozen(key);
    setBusy(true);
    setError('');
    try {
      const result = await command(
        `/conversations/${conversation.id}/exports`,
        exportRequestBody({
          policyVersion: conversation.version,
          loaded,
          selection,
          purpose,
          retryKey: key.key,
        }),
      );
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Schach-selected-messages.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      // Completed: a later export is a new review with a new audit.
      rememberExportRetryKey(scope, null);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      wide
      title="Export selected messages"
      description="Choose up to 100 loaded messages. The export is an independent copy: it can be shared outside this conversation, cannot be recalled and is recorded in a private audit. Attachment files and earlier revisions are not included."
      onClose={onClose}
    >
      <form
        className="connect-dialog-body connect-export"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Label>
          Purpose
          <Textarea
            required
            maxLength={1000}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
          />
        </Label>
        <div className="connect-export-toolbar">
          <p role="status" aria-live="polite">
            {count} of {EXPORT_SELECTION_LIMIT} selected
            {full && '. Selection limit reached — clear a message to choose another.'}
          </p>
          <Button
            type="button"
            className="button button-secondary button-small"
            disabled={full || count === loaded.length}
            onClick={selectNewest}
          >
            Select newest {EXPORT_SELECTION_LIMIT}
          </Button>
          <Button
            type="button"
            className="button button-secondary button-small"
            disabled={count === 0}
            onClick={() => setSelection({})}
          >
            Clear selection
          </Button>
        </div>
        {changed.length > 0 && (
          <div role="alert" className="connect-export-changed">
            <p>
              {changed.length === 1 ? '1 selected message' : `${changed.length} selected messages`}{' '}
              changed after you reviewed it. Review the current text before exporting.
            </p>
            <Button
              type="button"
              className="button button-secondary button-small"
              onClick={() =>
                setSelection((current) =>
                  changed.reduce((next, id) => {
                    const copy = { ...next };
                    delete copy[id];
                    return copy;
                  }, current),
                )
              }
            >
              Remove changed messages from selection
            </Button>
          </div>
        )}
        <fieldset className="connect-export-list">
          <legend>Messages to export</legend>
          {newestFirst.map((m) => {
            const checked = m.id in selection;
            const time = new Date(m.createdAt).toLocaleString(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
            });
            const text = (chatMediaBody(m.body, m) || 'Message with attachment').slice(0, 140);
            return (
              <label key={m.id}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && full}
                  onChange={(e) => choose(m, e.target.checked)}
                />
                <span>
                  {attributedAuthor(names[m.senderId] ?? 'Company member', m.automation)}, {time}: {text}
                </span>
              </label>
            );
          })}
          {loaded.length === 0 && <p>No loaded messages to export.</p>}
        </fieldset>
        <label className="connect-export-confirm">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
          />
          <span>{INDEPENDENT_COPY_CONFIRMATION}</span>
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="connect-dialog-footer">
          <Button type="button" className="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            disabled={!ready}
          >
            {busy
              ? 'Exporting…'
              : retrying
                ? 'Retry export'
                : `Export ${count} selected ${count === 1 ? 'message' : 'messages'}`}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
