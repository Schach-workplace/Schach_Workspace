// T022.01–.03: the room's threads (a forum's topics), newest activity first,
// with the reader's follow state and unread replies. Filters: following,
// forum tag and resolved. Rows come only from the server's scoped list.
import { attributedAuthor } from '../../../shared/communication/attribution';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { WorkspaceSelect, SelectOption } from '@/components/ui/workspace-select';
import {
  DEFAULT_THREAD_FILTER,
  THREAD_LIST_INCOMPLETE_TEXT,
  appendThreadPage,
  followStateLabel,
  parseThreadList,
  replyCountLabel,
  threadListPath,
  threadUnreadLabel,
  type ThreadFilter,
  type ThreadListRow,
} from '../../../shared/communication/threads';
import { externalAuthorName } from '../../../shared/communication/externalChannels';
import type { Message } from './types';

type Command = <T>(path: string, body: unknown, method?: string) => Promise<T>;

export default function ThreadList({
  conversationId,
  forum,
  forumTags,
  command,
  names,
  preview,
  onOpen,
}: {
  conversationId: string;
  forum: boolean;
  forumTags: string[];
  command: Command;
  names: Record<string, string>;
  preview: (m: Message) => string;
  onOpen: (root: Message) => void;
}) {
  const [filter, setFilter] = useState<ThreadFilter>(DEFAULT_THREAD_FILTER);
  const [rows, setRows] = useState<ThreadListRow<Message>[]>([]);
  const [cursor, setCursor] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [complete, setComplete] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  async function load(next: ThreadFilter, after = '') {
    const id = ++request.current;
    setBusy(true);
    setError('');
    try {
      const page = parseThreadList<Message>(
        await command(`/conversations/${conversationId}${threadListPath(next, after)}`, undefined, 'GET'),
      );
      if (id !== request.current) return;
      setRows((current) => (after ? appendThreadPage(current, page) : page.threads));
      setCursor(page.cursor ?? '');
      setHasMore(!!page.hasMore);
      setComplete(page.complete !== false);
      setLoaded(true);
    } catch (e) {
      if (id !== request.current) return;
      // A failed first page shows nothing stale.
      if (!after) setRows([]);
      setError((e as Error).message);
    } finally {
      if (id === request.current) setBusy(false);
    }
  }
  useEffect(() => {
    void load(filter);
    return () => {
      request.current++;
    };
  }, [conversationId, filter.following, filter.tag, filter.resolved]);
  const noun = forum ? 'topics' : 'threads';
  return (
    <div className="connect-thread-list">
      <div className="connect-thread-filters" role="group" aria-label={`Filter ${noun}`}>
        <Button
          aria-pressed={!filter.following}
          onClick={() => setFilter({ ...filter, following: false })}
        >
          All {noun}
        </Button>
        <Button
          aria-pressed={filter.following}
          onClick={() => setFilter({ ...filter, following: true })}
        >
          Following
        </Button>
        {forum && forumTags.length > 0 && (
          <Label>
            Tag
            <WorkspaceSelect
              aria-label="Filter by tag"
              value={filter.tag}
              onValueChange={(tag) => setFilter({ ...filter, tag })}
            >
              <SelectOption value="">Any tag</SelectOption>
              {forumTags.map((tag) => (
                <SelectOption key={tag} value={tag}>
                  {tag}
                </SelectOption>
              ))}
            </WorkspaceSelect>
          </Label>
        )}
        {forum && (
          <Label>
            Status
            <WorkspaceSelect
              aria-label="Filter by status"
              value={filter.resolved}
              onValueChange={(resolved) =>
                setFilter({ ...filter, resolved: resolved as ThreadFilter['resolved'] })
              }
            >
              <SelectOption value="">Any status</SelectOption>
              <SelectOption value="false">Open</SelectOption>
              <SelectOption value="true">Resolved</SelectOption>
            </WorkspaceSelect>
          </Label>
        )}
      </div>
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
      {loaded && !complete && <p className="connect-hint">{THREAD_LIST_INCOMPLETE_TEXT}</p>}
      {loaded && !rows.length && !error && (
        <p className="connect-hint">
          {filter.following ? `You are not following any ${noun} here.` : `No ${noun} yet.`}
        </p>
      )}
      <ul className="connect-thread-rows" aria-busy={busy}>
        {rows.map((row) => {
          const unread = threadUnreadLabel(row.unread);
          const state = followStateLabel(row);
          const author = row.root.external
            ? externalAuthorName(row.root.external)
            : attributedAuthor(names[row.root.senderId] ?? 'Company member', row.root.automation);
          return (
            <li key={row.rootId}>
              <Button
                className="connect-thread-row"
                aria-label={`Open ${forum ? 'topic' : 'thread'} by ${author}: ${preview(row.root)}. ${replyCountLabel(row.replyCount)}${unread ? ', ' + unread : ''}${row.resolved ? ', resolved' : ''}`}
                onClick={() => onOpen(row.root)}
              >
                <strong>{author}</strong>
                <span className="connect-thread-preview">{preview(row.root)}</span>
                <small>
                  {replyCountLabel(row.replyCount)}
                  {state ? ` · ${state}` : ''}
                  {row.resolved ? ' · Resolved' : ''}
                </small>
                {row.tags.length > 0 && (
                  <span className="connect-thread-tags">
                    {row.tags.map((tag) => (
                      <span key={tag} className="connect-tag connect-tag-on">
                        {tag}
                      </span>
                    ))}
                  </span>
                )}
                {unread && <span className="connect-thread-unread">{unread}</span>}
              </Button>
            </li>
          );
        })}
      </ul>
      {hasMore && (
        <Button disabled={busy} onClick={() => void load(filter, cursor)}>
          {busy ? `Loading more ${noun}…` : `Load more ${noun}`}
        </Button>
      )}
    </div>
  );
}
