import { useRef, useState } from 'react';
import { FieldGroup } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Modal } from '../components/UI';
import { editedMentionAll, editedMentions } from '../../../shared/communication/mentions';
import { messageBodyProblem, sanitizeRichInput } from '../../../shared/communication/richText';
import { EmojiPicker, FormattingToolbar, useRichEditing } from './RichComposerTools';
import type { Message } from './types';

export interface MessageEdit {
  expectedRevision: number;
  body: string;
  format?: string;
  mentionIds?: string[];
  mentionAll?: boolean;
}

/**
 * The edit payload for a message. With a negotiated format (a server that
 * knows T021) the edit carries the format and the narrowed mentions; against
 * an older server it is exactly the legacy {expectedRevision, body}.
 */
export function messageEdit(
  message: Message,
  body: string,
  format: string | undefined,
  names: Record<string, string>,
): MessageEdit {
  if (!format) return { expectedRevision: message.revision, body };
  const clean = sanitizeRichInput(body);
  return {
    expectedRevision: message.revision,
    body: clean,
    format,
    mentionIds: editedMentions(message.body, clean, message.mentionIds ?? [], names),
    ...(message.mentionAll ? { mentionAll: editedMentionAll(message.body, clean, true) } : {}),
  };
}

/** Connect 2.0 T021.02: edit a message with the same tools as the composer. */
export default function MessageEditDialog({
  message,
  format,
  names,
  onClose,
  onSubmit,
}: {
  message: Message;
  format?: string;
  names: Record<string, string>;
  onClose: () => void;
  onSubmit: (edit: MessageEdit) => Promise<void>;
}) {
  const [value, setValue] = useState(message.body);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const editing = useRichEditing(field, value, setValue);
  return (
    <Modal open title="Edit message" onClose={onClose}>
      <FieldGroup
        as="form"
        className="connect-dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          const edit = messageEdit(message, value, format, names);
          const problem = messageBodyProblem(edit.body, format ? format : (message.format ?? ''));
          if (problem) {
            setError(problem);
            return;
          }
          setBusy(true);
          setError('');
          void onSubmit(edit)
            .catch((e: Error) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      >
        <FormattingToolbar
          label="Edit formatting"
          formatting={!!format}
          disabled={busy}
          emojiOpen={emojiOpen}
          onFormat={editing.format}
          onEmoji={() => setEmojiOpen((open) => !open)}
        />
        {emojiOpen && (
          <EmojiPicker
            onPick={(emoji) => {
              editing.insert(emoji);
              setEmojiOpen(false);
            }}
            onClose={() => {
              setEmojiOpen(false);
              field.current?.focus();
            }}
          />
        )}
        <Label>
          Message text
          <Textarea
            ref={field}
            required
            maxLength={20000}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (format && editing.shortcut(e)) return;
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </Label>
        {error && <p role="alert">{error}</p>}
        <div className="connect-dialog-footer">
          <Button type="button" className="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="default"
            size="workspace"
            className="button button-primary"
            disabled={busy || !value.trim()}
          >
            {busy ? 'Saving…' : 'Save edit'}
          </Button>
        </div>
      </FieldGroup>
    </Modal>
  );
}
