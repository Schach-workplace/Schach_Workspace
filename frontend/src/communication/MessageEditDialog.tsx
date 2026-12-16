import { useRef, useState } from 'react';
import { FieldGroup } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Modal } from '../components/UI';
import { messageEdit, type MessageEdit } from '../../../shared/communication/messageEdit';
import { messageBodyProblem } from '../../../shared/communication/richText';
import { EmojiPicker, FormattingToolbar, useRichEditing } from './RichComposerTools';
import type { Message } from './types';

export { messageEdit, type MessageEdit };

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
