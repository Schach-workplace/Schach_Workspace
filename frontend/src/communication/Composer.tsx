import { FieldGroup } from '@/components/ui/field';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useState, useId, useSyncExternalStore, useEffect, useRef } from 'react';
import { businessKey } from '../data/businessAttempts';
import { markDraftDurable, readDraft, writeDraft, subscribeDraft, type DraftScope } from './drafts';
import { classifySendError, offlineStore } from '../../../shared/communication/offline';
import { QueuedMessages, useOfflineStatus } from './QueuedMessages';
import type { Message, Member } from './types';
import { Clock, Ellipsis, Paperclip, SendHorizontal, Smile } from 'lucide-react';
import { ScheduleDialog, type ScheduleValue } from './ScheduledMessages';
import {
  editedMentions,
  insertMention,
  readMentionQuery,
  suggestedMentions,
} from '../../../shared/communication/mentions';
import {
  messageBodyProblem,
  messagePreview,
  sanitizeRichInput,
} from '../../../shared/communication/richText';
import { EmojiPicker, FormattingToolbar, useRichEditing } from './RichComposerTools';
interface Send {
  clientMessageId: string;
  body: string;
  replyToId: string;
  mentionIds?: string[];
  mentionAll?: boolean;
  format?: string;
}
export default function Composer({
  send,
  scope: providedScope,
  disabled,
  reply,
  onClearReply,
  members = [],
  names = {},
  canMentionAll = false,
  onAttach,
  format,
  onEditLast,
  durable = false,
  onSchedule,
  compact = false,
}: {
  compact?: boolean;
  /**
   * T027: schedule the draft instead of sending it now. Scheduling needs a
   * connection (it is never queued offline): the action is disabled offline.
   */
  onSchedule?: (input: Send, when: ScheduleValue) => Promise<void>;
  /**
   * T024: a chat composer whose draft may be kept on the device (where the
   * tenant policy allows) and whose sends can wait for a connection.
   */
  durable?: boolean;
  /** The negotiated rich format (T021); undefined sends legacy plain text. */
  format?: string;
  /** Arrow Up in an empty composer edits the last own message. */
  onEditLast?: () => void;
  scope?: DraftScope;
  members?: Member[];
  names?: Record<string, string>;
  canMentionAll?: boolean;
  onAttach?: () => void;
  send: (input: Send) => Promise<{ message: Message }>;
  disabled: boolean;
  reply: Message | null;
  onClearReply: () => void;
}) {
  const composerId = useId();
  const scope = providedScope ?? {
    serverOrigin: 'local',
    companyId: '',
    userId: '',
    conversationId: composerId,
  };
  const state = useSyncExternalStore(subscribeDraft, () => readDraft(scope));
  const {
    body: draft,
    mentionIds: mentions,
    mentionAll: all,
    pendingPayload: pending,
    busy,
    error,
  } = state;
  const field = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(draft.length);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const mention =
    focused && !dismissed && !busy && !pending && !disabled ? readMentionQuery(draft, caret) : null;
  const suggestions = suggestedMentions(mention, members, names, scope.userId, mentions);
  function chooseMention(id: string, name: string) {
    if (!mention) return;
    const added = insertMention(draft, mention, name);
    if (added.body.length > 20000) return;
    writeDraft(scope, { body: added.body, mentionIds: [...new Set([...mentions, id])] });
    setCaret(added.caret);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(added.caret, added.caret);
    });
  }
  const setMentions = (fn: (ids: string[]) => string[]) =>
    writeDraft(scope, { mentionIds: fn(readDraft(scope).mentionIds) });
  const setAll = (mentionAll: boolean) => writeDraft(scope, { mentionAll });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [mentionQuery, setMentionQuery] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [scheduling, setScheduling] = useState<Send | null>(null);
  const editing = useRichEditing(field, draft, (body) =>
    writeDraft(scope, { body, mentionIds: editedMentions(draft, body, mentions, names) }),
  );
  const offline = useOfflineStatus();
  const { serverOrigin, companyId, userId, conversationId, threadRootId } = scope;
  useEffect(() => {
    if (durable)
      markDraftDurable({ serverOrigin, companyId, userId, conversationId, ...(threadRootId ? { threadRootId } : {}) });
  }, [durable, serverOrigin, companyId, userId, conversationId, threadRootId]);
  const memberEpoch = members.find((m) => m.userId === scope.userId)?.epoch;
  /** T024: this composer's sends can wait for a connection right now. */
  const queueable = () => durable && offlineStore.serves(scope);
  async function enqueue(frozen: Send, attempts = 0) {
    try {
      await offlineStore.enqueue(scope, frozen, { attempts, ...(memberEpoch ? { memberEpoch } : {}) });
      if (alive.current) onClearReply();
      return true;
    } catch (e) {
      writeDraft(scope, { error: (e as Error).message, busy: false });
      return false;
    }
  }
  async function submit(input: Send) {
    if (readDraft(scope).busy) return;
    const frozen = Object.freeze({
      ...input,
      mentionIds: Object.freeze([...(input.mentionIds ?? [])]) as unknown as string[],
    });
    // Offline, or behind earlier queued messages of this room: wait in line.
    if (
      !pending &&
      queueable() &&
      (offlineStore.offline || navigator.onLine === false || offlineStore.has(scope.conversationId))
    ) {
      await enqueue(frozen);
      return;
    }
    writeDraft(scope, {
      pendingPayload: frozen,
      replyToId: frozen.replyToId,
      busy: true,
      error: '',
    });
    // The frozen payload is on the device before the request leaves it, so a
    // crash can only resend the same client ID.
    if (queueable()) await offlineStore.persistNow();
    try {
      await send(frozen);
      if (readDraft(scope).pendingPayload !== frozen) return;
      writeDraft(scope, {
        pendingPayload: null,
        body: '',
        mentionIds: [],
        mentionAll: false,
        replyToId: '',
        error: '',
        busy: false,
      });
      if (alive.current) onClearReply();
    } catch (e) {
      if (readDraft(scope).pendingPayload !== frozen) return;
      // No answer (connection lost): the same payload waits in the queue and
      // is sent under its client ID when the connection returns.
      if (queueable() && classifySendError(e) === 'transient' && (await enqueue(frozen, 1))) return;
      if (readDraft(scope).pendingPayload === frozen)
        writeDraft(scope, { error: (e as Error).message, busy: false });
    }
  }
  /** The draft as a send payload, or null with the problem shown. */
  function prepare(): Send | null {
    try {
      // T021: rich text is sent only when the server advertised it;
      // hidden controls are removed and the server's rule checked first.
      const body = format ? sanitizeRichInput(draft) : draft;
      const problem = messageBodyProblem(body, format ?? '');
      if (problem) {
        writeDraft(scope, { error: problem });
        return null;
      }
      return {
        clientMessageId: businessKey(),
        body,
        // As on mobile: the chosen reply, else the open thread's root.
        replyToId: reply?.id ?? scope.threadRootId ?? '',
        mentionIds: mentions,
        mentionAll: all,
        ...(format ? { format } : {}),
      };
    } catch {
      writeDraft(scope, { error: 'Could not prepare this message. Your draft is still here.' });
      return null;
    }
  }
  const scheduleAction = onSchedule && (
    <Button
      type="button"
      className="button"
      aria-label={offline ? 'Schedule send (needs a connection)' : 'Schedule send'}
      title={offline ? 'Scheduling needs a connection' : 'Schedule send'}
      disabled={disabled || busy || !!pending || !draft.trim() || offline || navigator.onLine === false}
      onClick={() => {
        const payload = prepare();
        if (payload) setScheduling(payload);
      }}
    >
      <Clock size={18} aria-hidden="true" />
      {compact && 'Schedule send'}
    </Button>
  );
  return (
    <FieldGroup
      as="form"
      className={compact ? 'connect-composer connect-composer-compact' : 'connect-composer'}
      onSubmit={(e) => {
        e.preventDefault();
        if (!draft.trim() || busy || disabled) return;
        // A retry sends its frozen payload; a new send is built once, the
        // same way as a scheduled one (prepare).
        const input = pending ?? prepare();
        if (input) void submit(input);
      }}
    >
      {reply && (
        <div className="connect-composer-reply">
          Reply to {messagePreview(reply.body, { format: reply.format }, 80)}{' '}
          <Button
            type="button"
            disabled={busy || !!pending}
            onClick={() => {
              writeDraft(scope, { replyToId: '' });
              onClearReply();
            }}
          >
            Cancel reply
          </Button>
        </div>
      )}
      <div id={`${composerId}-tools`} className="connect-composer-tools" hidden={compact && !toolsOpen}>
        <Collapsible className="connect-mentions">
          <CollapsibleTrigger>Mention participants</CollapsibleTrigger>
          <CollapsibleContent forceMount>
            <p>Selected: {mentions.map((id) => names[id] ?? 'Company member').join(', ') || 'None'}</p>
            <Label>
              Find participant
              <Input value={mentionQuery} onChange={(e) => setMentionQuery(e.target.value)} />
            </Label>
            {members
              .filter(
                (m) =>
                  m.active &&
                  (names[m.userId] ?? 'Company member')
                    .toLocaleLowerCase()
                    .includes(mentionQuery.toLocaleLowerCase()),
              )
              .map((m) => (
                <Label key={m.userId}>
                  <Input
                    type="checkbox"
                    disabled={disabled || busy || !!pending}
                    checked={mentions.includes(m.userId)}
                    onChange={(e) =>
                      setMentions((ids) =>
                        e.target.checked ? [...ids, m.userId] : ids.filter((id) => id !== m.userId),
                      )
                    }
                  />
                  {names[m.userId] ?? 'Company member'}
                </Label>
              ))}
            {canMentionAll && (
              <Label>
                <Input
                  type="checkbox"
                  disabled={disabled || busy || !!pending}
                  checked={all}
                  onChange={(e) => setAll(e.target.checked)}
                />
                Mention everyone (limited to once per five minutes)
              </Label>
            )}
          </CollapsibleContent>
        </Collapsible>
        {compact && format && (
          <FormattingToolbar
            includeEmoji={false}
            disabled={disabled || busy || !!pending}
            emojiOpen={emojiOpen}
            onFormat={editing.format}
            onEmoji={() => setEmojiOpen((open) => !open)}
          />
        )}
        {compact && scheduleAction}
      </div>
      {durable && <QueuedMessages conversationId={scope.conversationId} threadRootId={scope.threadRootId ?? ''} />}
      {error && (
        <p role="alert">
          {error}
          {pending && ' Your message is waiting for a confirmed response.'}
        </p>
      )}
      {!!suggestions.length && (
        <div
          className="connect-mention-suggestions"
          aria-label="Mention suggestions"
          role="group"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget) && e.relatedTarget !== field.current)
              setFocused(false);
          }}
        >
          {suggestions.map(({ id, name }) => (
            <Button
              type="button"
              key={id}
              onMouseDown={(e) => e.preventDefault()}
              aria-label={'Mention ' + name}
              onClick={() => chooseMention(id, name)}
            >
              {name}
            </Button>
          ))}
        </div>
      )}
      <Label htmlFor={composerId}>Message</Label>
      {!compact && <FormattingToolbar
        formatting={!!format}
        disabled={disabled || busy || !!pending}
        emojiOpen={emojiOpen}
        onFormat={editing.format}
        onEmoji={() => setEmojiOpen((open) => !open)}
      />}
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
      <div className="connect-send-row">
        {onAttach && (
          <Button
            type="button"
            className="button"
            aria-label={offline && durable ? 'Attach media (needs a connection)' : 'Attach media'}
            disabled={disabled || busy || !!pending || (offline && durable)}
            onClick={onAttach}
          >
            <Paperclip size={18} aria-hidden="true" />
          </Button>
        )}
        {compact && (
          <Button
            type="button"
            className="connect-icon"
            aria-label="Insert emoji"
            title="Insert emoji"
            aria-haspopup="dialog"
            aria-expanded={emojiOpen}
            disabled={disabled || busy || !!pending}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setEmojiOpen((open) => !open)}
          >
            <Smile size={19} aria-hidden="true" />
          </Button>
        )}
        <Textarea
          ref={field}
          id={composerId}
          rows={1}
          maxLength={20000}
          disabled={disabled || busy || !!pending}
          value={draft}
          onFocus={(e) => {
            setFocused(true);
            setCaret(e.currentTarget.selectionStart);
          }}
          onBlur={(e) => {
            if (!e.relatedTarget?.closest('.connect-mention-suggestions')) setFocused(false);
          }}
          onSelect={(e) => {
            const { selectionStart, selectionEnd } = e.currentTarget;
            setCaret(selectionStart === selectionEnd ? selectionStart : -1);
          }}
          onChange={(e) => {
            const { value, selectionStart } = e.currentTarget;
            setDismissed(false);
            setCaret(selectionStart);
            writeDraft(scope, {
              body: value,
              mentionIds: editedMentions(draft, value, mentions, names),
            });
          }}
          onKeyDown={(e) => {
            if (format && editing.shortcut(e)) return;
            if (
              e.key === 'ArrowUp' &&
              onEditLast &&
              !draft &&
              !e.shiftKey &&
              !e.altKey &&
              !e.ctrlKey &&
              !e.metaKey
            ) {
              e.preventDefault();
              onEditLast();
              return;
            }
            if (e.key === 'Escape' && suggestions.length) {
              e.stopPropagation();
              setDismissed(true);
            }
            if (e.key === 'ArrowDown' && suggestions.length && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form
                ?.querySelector<HTMLButtonElement>('.connect-mention-suggestions button')
                ?.focus();
            }
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229
            ) {
              e.preventDefault();
              if (suggestions.length) chooseMention(suggestions[0].id, suggestions[0].name);
              else e.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder="Write a message…"
        />
        {compact ? (
          <Button
            type="button"
            className="connect-icon"
            aria-label="Message tools"
            title="Message tools"
            aria-controls={`${composerId}-tools`}
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen((open) => !open)}
          >
            <Ellipsis size={20} aria-hidden="true" />
          </Button>
        ) : scheduleAction}
        <Button
          variant="default"
          size="workspace"
          className="button button-primary"
          disabled={disabled || busy || !draft.trim()}
        >
          {compact && !pending ? (
            <SendHorizontal size={19} aria-hidden="true" />
          ) : (
            <span aria-hidden="true">{pending && !busy ? 'Retry' : 'Send'}</span>
          )}
          <span className="sr-only">
            {busy ? 'Sending…' : pending ? 'Retry same message' : 'Send'}
          </span>
        </Button>
      </div>
      {pending && !busy && (
        <Button
          type="button"
          onClick={() => {
            writeDraft(scope, { pendingPayload: null, error: '' });
          }}
        >
          Return to draft
        </Button>
      )}
      {scheduling && onSchedule && (
        <ScheduleDialog
          preview={messagePreview(scheduling.body, { format: scheduling.format }, 120)}
          onClose={() => setScheduling(null)}
          onSchedule={async (when) => {
            await onSchedule(scheduling, when);
            setScheduling(null);
            writeDraft(scope, { body: '', mentionIds: [], mentionAll: false, replyToId: '', error: '' });
            if (alive.current) onClearReply();
          }}
        />
      )}
    </FieldGroup>
  );
}
