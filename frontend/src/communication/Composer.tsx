import { useState, useId, useSyncExternalStore, useEffect, useRef } from 'react';
import { businessKey } from '../data/businessAttempts';
import { readDraft, writeDraft, subscribeDraft, type DraftScope } from './drafts';
import type { Message, Member } from './types';
import { Paperclip } from 'lucide-react';
import {
  editedMentions,
  insertMention,
  readMentionQuery,
  suggestedMentions,
} from '../../../shared/communication/mentions';
interface Send {
  clientMessageId: string;
  body: string;
  replyToId: string;
  mentionIds?: string[];
  mentionAll?: boolean;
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
}: {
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
  const mention = focused && !dismissed && !busy && !pending && !disabled
    ? readMentionQuery(draft, caret) : null;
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
  async function submit(input: Send) {
    if (readDraft(scope).busy) return;
    const frozen = Object.freeze({
      ...input,
      mentionIds: Object.freeze([...(input.mentionIds ?? [])]) as unknown as string[],
    });
    writeDraft(scope, {
      pendingPayload: frozen,
      replyToId: frozen.replyToId,
      busy: true,
      error: '',
    });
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
      if (readDraft(scope).pendingPayload === frozen)
        writeDraft(scope, { error: (e as Error).message, busy: false });
    }
  }
  return (
    <form
      className="connect-composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (!draft.trim() || busy || disabled) return;
        try {
          void submit(
            pending ?? {
              clientMessageId: businessKey(),
              body: draft,
              replyToId: reply?.id ?? '',
              mentionIds: mentions,
              mentionAll: all,
            },
          );
        } catch {
          writeDraft(scope, { error: 'Could not prepare this message. Your draft is still here.' });
        }
      }}
    >
      {reply && (
        <div className="connect-composer-reply">
          Reply to {reply.body.slice(0, 80)}{' '}
          <button
            type="button"
            disabled={busy || !!pending}
            onClick={() => {
              writeDraft(scope, { replyToId: '' });
              onClearReply();
            }}
          >
            Cancel reply
          </button>
        </div>
      )}
      <details className="connect-mentions">
        <summary>Mention participants</summary>
        <p>Selected: {mentions.map((id) => names[id] ?? 'Company member').join(', ') || 'None'}</p>
        <label>
          Find participant
          <input value={mentionQuery} onChange={(e) => setMentionQuery(e.target.value)} />
        </label>
        {members
          .filter(
            (m) =>
              m.active &&
              (names[m.userId] ?? 'Company member')
                .toLocaleLowerCase()
                .includes(mentionQuery.toLocaleLowerCase()),
          )
          .map((m) => (
            <label key={m.userId}>
              <input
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
            </label>
          ))}
        {canMentionAll && (
          <label>
            <input
              type="checkbox"
              disabled={disabled || busy || !!pending}
              checked={all}
              onChange={(e) => setAll(e.target.checked)}
            />
            Mention everyone (limited to once per five minutes)
          </label>
        )}
      </details>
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
            <button type="button" key={id} onMouseDown={(e) => e.preventDefault()} aria-label={'Mention ' + name}
              onClick={() => chooseMention(id, name)}>
              {name}
            </button>
          ))}
        </div>
      )}
      <label htmlFor={composerId}>Message</label>
      <div className="connect-send-row">
        {onAttach && (
          <button type="button" className="button" aria-label="Attach media" disabled={disabled || busy || !!pending} onClick={onAttach}>
            <Paperclip size={18} aria-hidden="true" />
          </button>
        )}
        <textarea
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
            writeDraft(scope, { body: value, mentionIds: editedMentions(draft, value, mentions, names) });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && suggestions.length) {
              e.stopPropagation();
              setDismissed(true);
            }
            if (e.key === 'ArrowDown' && suggestions.length && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.querySelector<HTMLButtonElement>('.connect-mention-suggestions button')?.focus();
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault();
              if (suggestions.length) chooseMention(suggestions[0].id, suggestions[0].name);
              else e.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder="Write a message…"
        />
        <button className="button button-primary" disabled={disabled || busy || !draft.trim()}>
          <span aria-hidden="true">{pending && !busy ? 'Retry' : 'Send'}</span>
          <span className="sr-only">{busy ? 'Sending…' : pending ? 'Retry same message' : 'Send'}</span>
        </button>
      </div>
      {pending && !busy && (
          <button
            type="button"
            onClick={() => {
              writeDraft(scope, { pendingPayload: null, error: '' });
            }}
          >
            Return to draft
          </button>
      )}
    </form>
  );
}
