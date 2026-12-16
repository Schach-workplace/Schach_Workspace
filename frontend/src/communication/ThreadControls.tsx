// T022.02/.03: follow state, unread replies and forum topic state for the open
// thread. Every action is checked again by the server; the controls only
// reflect the reader's summary (canFollow, canEdit).
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  followControl,
  followStateLabel,
  replyCountLabel,
  threadActionPath,
  threadUnreadLabel,
  toggleTopicTag,
  parseThreadSummary,
  THREAD_CHANGED_TEXT,
  type ThreadSummary,
} from '../../../shared/communication/threads';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

export default function ThreadControls({
  conversationId,
  summary,
  offeredTags,
  command,
  onSummary,
}: {
  conversationId: string;
  summary: ThreadSummary | null;
  offeredTags: string[];
  command: Command;
  onSummary: (summary: ThreadSummary) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!summary) return null;
  const follow = followControl(summary);
  const unread = threadUnreadLabel(summary.unread);
  const state = followStateLabel(summary);
  async function act(path: string, body: unknown, method = 'POST') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await command<{ thread?: unknown }>(
        `/conversations/${conversationId}${path}`,
        body,
        method,
      );
      const next = parseThreadSummary(result?.thread);
      if (next) onSummary(next);
    } catch (e) {
      setError((e as Error).message);
      // Someone else changed the topic first: show its current state so the
      // next action starts from the latest revision.
      if ((e as { status?: number }).status === 409) {
        try {
          const latest = await command<{ thread?: unknown }>(
            `/conversations/${conversationId}${threadActionPath(summary!.rootId)}`,
            undefined,
            'GET',
          );
          const next = parseThreadSummary(latest?.thread);
          if (next) {
            onSummary(next);
            setError(THREAD_CHANGED_TEXT);
          }
        } catch {
          // Keep the conflict message; the periodic refresh catches up.
        }
      }
    } finally {
      setBusy(false);
    }
  }
  const root = summary.rootId;
  return (
    <div className="connect-thread-controls" aria-label="Thread status">
      <p className="connect-hint">
        {replyCountLabel(summary.replyCount)}
        {state ? ` · ${state}` : ''}
        {summary.forum && summary.resolved ? ' · Resolved' : ''}
      </p>
      {unread && (
        <p className="connect-thread-unread" role="status">
          {unread}
        </p>
      )}
      {follow && (
        <Button
          aria-pressed={follow.pressed}
          disabled={busy}
          onClick={() => void act(threadActionPath(root, 'follow'), { following: follow.next })}
        >
          {follow.label}
        </Button>
      )}
      {summary.forum && (summary.tags.length > 0 || summary.canEdit) && (
        <div className="connect-thread-tags" role="group" aria-label="Topic tags">
          {summary.canEdit
            ? offeredTags.map((tag) => {
                const on = summary.tags.includes(tag);
                return (
                  <Button
                    key={tag}
                    aria-pressed={on}
                    disabled={busy}
                    className={on ? 'connect-tag connect-tag-on' : 'connect-tag'}
                    onClick={() =>
                      void act(
                        threadActionPath(root),
                        {
                          expectedRevision: summary.revision,
                          tags: toggleTopicTag(summary.tags, tag, offeredTags),
                        },
                        'PATCH',
                      )
                    }
                  >
                    {tag}
                  </Button>
                );
              })
            : summary.tags.map((tag) => (
                <span key={tag} className="connect-tag connect-tag-on">
                  {tag}
                </span>
              ))}
        </div>
      )}
      {summary.forum && summary.canEdit && (
        <Button
          aria-pressed={summary.resolved}
          disabled={busy}
          onClick={() =>
            void act(
              threadActionPath(root),
              { expectedRevision: summary.revision, resolved: !summary.resolved },
              'PATCH',
            )
          }
        >
          {summary.resolved ? 'Reopen topic' : 'Mark resolved'}
        </Button>
      )}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </div>
  );
}
