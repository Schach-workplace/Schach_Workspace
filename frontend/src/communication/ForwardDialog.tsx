// Connect 2.0 T027.03–04: forward one message to another conversation. The
// dialog shows the source (this message) and, once a destination is chosen,
// the server's preview of what will be posted there: the text only, the
// attachments left out and who can follow the source reference. Nothing is
// posted until the user confirms; the server checks everything again.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Modal } from '../components/UI';
import { ApiError } from '../data/api';
import { businessKey } from '../data/businessAttempts';
import { messagePreview } from '../../../shared/communication/richText';
import { EXTERNAL_CHANNEL_NOTICE } from '../../../shared/communication/externalChannels';
import {
  EXTERNAL_FORWARD_CODE,
  EXTERNAL_FORWARD_CONFIRM,
  forwardDestinationLabel,
  forwardDestinations,
  forwardPath,
  forwardPreviewNotes,
  forwardPreviewPath,
  forwardRefusalText,
  forwardsOutside,
  type ForwardPreview,
} from '../../../shared/communication/scheduling';
import type { Conversation, Message } from './types';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

export default function ForwardDialog({
  message,
  sourceConversationId,
  sourceTitle,
  rooms,
  label,
  command,
  onClose,
  onForwarded,
}: {
  message: Message;
  sourceConversationId: string;
  sourceTitle: string;
  rooms: readonly Conversation[];
  label: (room: Conversation) => string;
  command: Command;
  onClose: () => void;
  onForwarded: (destination: Conversation) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [destination, setDestination] = useState<Conversation | null>(null);
  const [preview, setPreview] = useState<ForwardPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // T052: the channel was shared outside after the list was read, and the
  // sender's yes to that; both belong to one chosen destination.
  const [refusedExternal, setRefusedExternal] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const external = forwardsOutside(destination, preview, refusedExternal);
  // One client ID per dialog: a retry after a lost answer is the same forward.
  const [clientMessageId] = useState(() => businessKey());
  // The parent's command changes identity on every render; the preview
  // depends only on the chosen destination.
  const commandRef = useRef(command);
  commandRef.current = command;
  const options = useMemo(
    () =>
      forwardDestinations(rooms, sourceConversationId).filter((room) =>
        label(room).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
      ),
    [rooms, sourceConversationId, label, query],
  );
  useEffect(() => {
    setPreview(null);
    setError('');
    setRefusedExternal(false);
    setConfirmed(false);
    if (!destination) return;
    let live = true;
    commandRef
      .current<ForwardPreview>(forwardPreviewPath(destination.id, sourceConversationId, message.id), undefined, 'GET')
      .then((answer) => live && setPreview(answer))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [destination, sourceConversationId, message.id]);
  return (
    <Modal open title="Forward message" description={`From ${sourceTitle}`} onClose={onClose}>
      <FieldGroup
        as="form"
        className="connect-dialog-body connect-forward"
        onSubmit={(e) => {
          e.preventDefault();
          // A portal still bubbles through React: never submit the composer.
          e.stopPropagation();
          if (!destination || !preview?.allowed || busy || (external && !confirmed)) return;
          setBusy(true);
          setError('');
          void command(forwardPath(destination.id), {
            clientMessageId,
            sourceConversationId,
            sourceMessageId: message.id,
            ...(external ? { confirmExternal: true } : {}),
          })
            .then(() => onForwarded(destination))
            .catch((e: unknown) => {
              if (e instanceof ApiError && e.code === EXTERNAL_FORWARD_CODE) setRefusedExternal(true);
              setError(
                e instanceof ApiError && e.code === 'forwarding_not_allowed'
                  ? forwardRefusalText(e.code)
                  : (e as Error).message,
              );
            })
            .finally(() => setBusy(false));
        }}
      >
        <blockquote className="connect-forward-source">
          {messagePreview(message.body, { format: message.format }, 280) || 'Attachment only'}
        </blockquote>
        <Label htmlFor={id + '-find'}>
          Find a conversation
          <Input id={id + '-find'} value={query} onChange={(e) => setQuery(e.target.value)} />
        </Label>
        <fieldset className="connect-forward-destinations">
          <legend>Forward to</legend>
          {options.length === 0 && <p>No conversation you can post in matches.</p>}
          {options.slice(0, 50).map((room) => (
            <Label key={room.id}>
              <input
                type="radio"
                name={id + '-destination'}
                checked={destination?.id === room.id}
                onChange={() => setDestination(room)}
              />
              {forwardDestinationLabel(label(room), room)}
            </Label>
          ))}
        </fieldset>
        {destination && !preview && !error && <p role="status">Checking…</p>}
        {preview && !preview.allowed && <p role="alert">{forwardRefusalText(preview.reason)}</p>}
        {preview?.allowed && (
          <ul className="connect-forward-notes" aria-label="What will be forwarded">
            {forwardPreviewNotes(preview).map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        {external && preview?.allowed && (
          <div className="connect-external-notice" role="note">
            <p>{EXTERNAL_CHANNEL_NOTICE}</p>
            <Label>
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              {EXTERNAL_FORWARD_CONFIRM}
            </Label>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="connect-dialog-footer">
          <Button type="button" className="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            disabled={busy || !preview?.allowed || (external && !confirmed)}
          >
            {busy ? 'Forwarding…' : destination ? `Forward to ${label(destination)}` : 'Forward'}
          </Button>
        </div>
      </FieldGroup>
    </Modal>
  );
}
