import { attributedAuthor } from '../../../shared/communication/attribution';
import { FieldGroup } from '@/components/ui/field';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useEffect, useRef, useState, useEffectEvent } from 'react';
import { Bookmark, Pin, Search, BarChart3 } from 'lucide-react';
import type { Message } from './types';
import type { WorkspaceData } from '../types';
import {
  directorySearchParams,
  localDayStart,
  mergeSearchPage,
  messageSearchParams,
  messageSearchQuery,
  parseSearchQuery,
  recentSearches,
  recentSearchKey,
  rememberSearch,
  resolveByName,
  searchRestartRequired,
  searchSnippet,
  searchTerms,
  type MessageSearchHit,
  type MessageSearchPage,
  type SearchPerson,
  type SearchRoom,
  type TextSegment,
} from '../../../shared/communication/search';
import { externalAuthorName } from '../../../shared/communication/externalChannels';
import '../styles/connect-dialogs.css';

type Scope = 'messages' | 'rooms' | 'people';

/** A search as it was submitted: its text and the filter controls then. */
interface SubmittedSearch {
  text: string;
  fileOnly: boolean;
  thisRoom: boolean;
  fromDay: string;
  toDay: string;
}

/** Matches as <mark> elements: text only, never HTML (T023, T021). */
export function Highlighted({ segments }: { segments: TextSegment[] }) {
  return (
    <>
      {segments.map((s, i) => (s.match ? <mark key={i}>{s.text}</mark> : <span key={i}>{s.text}</span>))}
    </>
  );
}

export default function DailyTools({
  conversation,
  data,
  command,
  select,
  initialMode = '',
}: {
  initialMode?: string;
  conversation: string;
  data: WorkspaceData;
  command: <T>(path: string, body: unknown, method?: string) => Promise<T>;
  select: (id: string, messageId: string) => void;
}) {
  const [briefing, setBriefing] = useState<{
    visibleTaskCount: number;
    visibleOpenRequestCount: number;
    oldestVisibleOpenRequestAgeSeconds: number;
    notice: string;
  } | null>(null);
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<Scope>('messages');
  const [fileOnly, setFileOnly] = useState(false);
  const [thisRoom, setThisRoom] = useState(false);
  const [fromDay, setFromDay] = useState('');
  const [toDay, setToDay] = useState('');
  const [results, setResults] = useState<Message[]>([]);
  const [hits, setHits] = useState<MessageSearchHit[]>([]);
  const [rooms, setRooms] = useState<Record<string, SearchRoom>>({});
  const [roomHits, setRoomHits] = useState<SearchRoom[]>([]);
  const [people, setPeople] = useState<SearchPerson[]>([]);
  const [terms, setTerms] = useState<string[]>([]);
  const [next, setNext] = useState('');
  const [asked, setAsked] = useState<SubmittedSearch | null>(null);
  const [reminders, setReminders] = useState<Record<string, string>>({});
  const [mode, setMode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attention, setAttention] = useState<Record<string, number>>({});
  const request = useRef(0);
  const recentKey = recentSearchKey({ companyId: data.company?.id ?? '', userId: data.me?.id ?? '' });
  const [recent, setRecent] = useState<string[]>(() => recentSearches(recentKey));
  const people$ = data.people ?? [];

  async function load(kind: string) {
    setError('');
    try {
      const path = kind === 'pins' ? `/conversations/${conversation}/pins` : '/communication/saved';
      const result = await command<{ messages: Message[]; reminders?: Record<string, string> }>(
        path,
        undefined,
        'GET',
      );
      setResults(result.messages);
      setReminders(result.reminders ?? {});
      setMode(kind);
    } catch (e) {
      setResults([]);
      setReminders({});
      setError((e as Error).message);
    }
  }

  /** The search as the controls are now; a new search starts from this. */
  function current(text: string): SubmittedSearch {
    return { text, fileOnly, thisRoom, fromDay, toDay };
  }

  /**
   * Message search (T023): filters, signed cursor pages, restart on 409.
   * Load more and the refresh repeat the submitted search exactly, never
   * what the field or the controls show later.
   */
  async function searchMessages(search: SubmittedSearch, cursor = '', background = false) {
    const id = ++request.current;
    const { text, fileOnly, thisRoom, fromDay, toDay } = search;
    if (!cursor && !background) setAsked(search);
    const parsed = parseSearchQuery(text);
    if (fileOnly) parsed.hasFile = true;
    // The controls below the field are filters too.
    if (fileOnly || (thisRoom && conversation) || fromDay || toDay)
      parsed.problems = parsed.problems.filter((p) => !p.startsWith('Enter words'));
    if (parsed.problems.length) {
      setError(parsed.problems[0]);
      return;
    }
    setError('');
    if (!background) setBusy(true);
    try {
      const sender = parsed.from ? resolveByName(parsed.from, people$, (p) => p.name) : undefined;
      if (parsed.from && !sender) throw Error(`No single person matches “${parsed.from}”.`);
      let roomId = thisRoom && conversation ? conversation : undefined;
      if (parsed.in) {
        const found = await command<{ rooms: SearchRoom[] }>(
          `/connect/v2/search/rooms?${directorySearchParams(parsed.in)}`,
          undefined,
          'GET',
        );
        const room = resolveByName(parsed.in, found.rooms, (r) => r.title);
        if (!room) throw Error(`No single room matches “${parsed.in}”.`);
        roomId = room.id;
      }
      const query = messageSearchQuery(parsed, { senderId: sender?.id, roomId });
      if (fromDay) query.from = localDayStart(fromDay);
      if (toDay) query.to = localDayStart(toDay, 1);
      let page: MessageSearchPage;
      try {
        page = await command<MessageSearchPage>(
          `/connect/v2/search/messages?${messageSearchParams({ ...query, cursor: cursor || undefined })}`,
          undefined,
          'GET',
        );
      } catch (e) {
        if (!cursor || !searchRestartRequired(e)) throw e;
        // The cursor no longer fits (access, session or expiry): start over.
        cursor = '';
        page = await command<MessageSearchPage>(
          `/connect/v2/search/messages?${messageSearchParams(query)}`,
          undefined,
          'GET',
        );
      }
      if (id !== request.current) return;
      setHits((old) => (cursor ? mergeSearchPage(old, page.results) : page.results));
      setRooms((old) => ({
        ...(cursor ? old : {}),
        ...Object.fromEntries(page.rooms.map((r) => [r.id, r])),
      }));
      setTerms(searchTerms(parsed.text));
      setNext(page.nextCursor ?? '');
      setMode('search');
      if (!cursor && !background) setRecent(rememberSearch(recentKey, text));
    } catch (e) {
      if (id !== request.current) return;
      if (!cursor) setHits([]);
      setError((e as Error).message);
      setMode('search');
    } finally {
      if (id === request.current) setBusy(false);
    }
  }

  async function searchDirectory(kind: 'rooms' | 'people', text: string, cursor = '') {
    const id = ++request.current;
    if (!cursor) setAsked(current(text));
    setError('');
    setBusy(true);
    try {
      const page = await command<{ rooms?: SearchRoom[]; people?: SearchPerson[]; nextCursor?: string }>(
        `/connect/v2/search/${kind}?${directorySearchParams(text, cursor || undefined)}`,
        undefined,
        'GET',
      );
      if (id !== request.current) return;
      if (kind === 'rooms') setRoomHits((old) => (cursor ? mergeSearchPage(old, page.rooms ?? []) : (page.rooms ?? [])));
      else setPeople((old) => (cursor ? mergeSearchPage(old, page.people ?? []) : (page.people ?? [])));
      setNext(page.nextCursor ?? '');
      setMode(kind);
    } catch (e) {
      if (id !== request.current) return;
      if (searchRestartRequired(e) && cursor) return void searchDirectory(kind, text);
      setError((e as Error).message);
      setMode(kind);
    } finally {
      if (id === request.current) setBusy(false);
    }
  }

  function submit(text = q) {
    if (scope === 'messages') void searchMessages(current(text));
    else void searchDirectory(scope, text);
  }

  useEffect(() => {
    if (initialMode) void load(initialMode);
  }, []);
  const refreshResults = useEffectEvent(() => {
    if (mode === 'saved' || mode === 'pins') void load(mode);
    // Only an unpaged result list is refreshed, so loaded pages never jump.
    else if (mode === 'search' && asked && !busy && hits.length <= 20 && !next) void searchMessages(asked, '', true);
  });
  useEffect(() => {
    if (!mode) return;
    const timer = setInterval(() => refreshResults(), 15000);
    return () => clearInterval(timer);
  }, [mode]);
  useEffect(() => {
    if (!conversation) return;
    // Scope the summary to this room; the unscoped list stops at 100 rooms.
    void command<{ conversations: { conversationId: string; unread: number }[] }>(
      `/communication/attention?conversationIds=${encodeURIComponent(conversation)}`,
      undefined,
      'GET',
    )
      .then((v) =>
        setAttention(Object.fromEntries(v.conversations.map((c) => [c.conversationId, c.unread]))),
      )
      .catch(() => {});
  }, [conversation]);
  // Undefined means unknown: show no count rather than a misleading zero.
  const unread: number | undefined = conversation ? attention[conversation] : undefined;
  const personName = (id: string) => people$.find((p) => p.id === id)?.name ?? 'Company member';
  const close = () => {
    request.current++;
    setMode('');
    setResults([]);
    setHits([]);
    setRoomHits([]);
    setPeople([]);
    setNext('');
  };
  const heading =
    mode === 'saved'
      ? 'Your saved messages and reminders'
      : mode === 'pins'
        ? 'Pins in this conversation'
        : mode === 'rooms'
          ? 'Rooms'
          : mode === 'people'
            ? 'People'
            : 'Search results';
  const shown =
    mode === 'search' ? hits.length : mode === 'rooms' ? roomHits.length : mode === 'people' ? people.length : results.length;
  const noun = mode === 'rooms' ? 'room' : mode === 'people' ? 'person' : 'message';
  const placeholder =
    scope === 'messages'
      ? 'Words, from:@name, in:#room, has:file, after:2026-01-31…'
      : scope === 'rooms'
        ? 'Room name or topic…'
        : 'Name…';
  return (
    <section className="connect-daily" aria-label="Find and save communication">
      <div className="connect-daily-modes" role="group" aria-label="Search for">
        {(['messages', 'rooms', 'people'] as const).map((s) => (
          <Button
            key={s}
            type="button"
            className="button button-secondary button-small"
            aria-pressed={scope === s}
            onClick={() => {
              setScope(s);
              setError('');
            }}
          >
            {s === 'messages' ? 'Messages' : s === 'rooms' ? 'Rooms' : 'People'}
          </Button>
        ))}
      </div>
      <FieldGroup
        as="form"
        className="connect-daily-search"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Label>
          {scope === 'messages' ? 'Search authorized messages' : scope === 'rooms' ? 'Find rooms' : 'Find people'}
          <span className="connect-search">
            <Search size={16} aria-hidden="true" />
            <Input
              value={q}
              maxLength={400}
              placeholder={placeholder}
              onChange={(e) => setQ(e.target.value)}
            />
          </span>
        </Label>
        <Button
          variant="default"
          size="workspace"
          className="button button-primary"
          disabled={busy || (scope === 'messages' && !q.trim() && !fileOnly && !thisRoom && !fromDay && !toDay)}
        >
          Search
        </Button>
      </FieldGroup>
      {scope === 'messages' && (
        <div className="connect-search-filters" role="group" aria-label="Message filters">
          <label>
            <input type="checkbox" checked={fileOnly} onChange={(e) => setFileOnly(e.target.checked)} /> With
            files
          </label>
          {conversation && (
            <label>
              <input type="checkbox" checked={thisRoom} onChange={(e) => setThisRoom(e.target.checked)} /> In
              this conversation
            </label>
          )}
          <label>
            From <input type="date" value={fromDay} onChange={(e) => setFromDay(e.target.value)} />
          </label>
          <label>
            To <input type="date" value={toDay} onChange={(e) => setToDay(e.target.value)} />
          </label>
        </div>
      )}
      {scope === 'messages' && !mode && recent.length > 0 && (
        <div className="connect-daily-modes" role="group" aria-label="Recent searches">
          {recent.map((r) => (
            <Button
              key={r}
              type="button"
              className="button button-small connect-text-button"
              onClick={() => {
                setQ(r);
                void searchMessages(current(r));
              }}
            >
              {r}
            </Button>
          ))}
        </div>
      )}
      <div className="connect-daily-modes" role="group" aria-label="Message collections">
        <Button
          type="button"
          className="button button-secondary button-small"
          aria-pressed={mode === 'saved'}
          onClick={() => void load('saved')}
        >
          <Bookmark size={14} aria-hidden="true" />
          Saved and reminders
        </Button>
        <Button
          type="button"
          className="button button-secondary button-small"
          aria-pressed={mode === 'pins'}
          disabled={!conversation}
          onClick={() => void load('pins')}
        >
          <Pin size={14} aria-hidden="true" />
          Pinned messages
        </Button>
        <Button
          type="button"
          className="button button-secondary button-small"
          onClick={() =>
            void command<typeof briefing>('/communication/briefing', undefined, 'GET')
              .then(setBriefing)
              .catch((e) => setError(e.message))
          }
        >
          <BarChart3 size={14} aria-hidden="true" />
          Published work briefing
        </Button>
        {conversation && unread === undefined && (
          <Badge className="pill pill-slate">Unread count unavailable</Badge>
        )}
        {conversation && unread !== undefined && (
          <Badge className={'pill ' + (unread ? 'pill-orange' : 'pill-slate')}>
            {unread} unread here
          </Badge>
        )}
      </div>
      {briefing && (
        <div className="connect-briefing">
          <dl>
            <div>
              <dt>Visible tasks</dt>
              <dd>{briefing.visibleTaskCount}</dd>
            </div>
            <div>
              <dt>Open requests</dt>
              <dd>{briefing.visibleOpenRequestCount}</dd>
            </div>
            <div>
              <dt>Oldest open request</dt>
              <dd>{Math.floor(briefing.oldestVisibleOpenRequestAgeSeconds / 3600)} h</dd>
            </div>
          </dl>
          <p>{briefing.notice}</p>
        </div>
      )}
      {mode && (
        <div className="connect-results">
          <header>
            <h3 aria-label={`${heading}: ${shown}${next ? ' shown, more available' : ''} ${shown === 1 ? noun : noun === 'person' ? 'people' : noun + 's'}`}>
              {heading}
              <span>{next ? `${shown}+` : shown}</span>
            </h3>
            <Button type="button" className="button button-small connect-text-button" onClick={close}>
              Close results
            </Button>
          </header>
          <ul>
            {mode === 'search' &&
              hits.map((m) => {
                const snippet = searchSnippet(m.body, m.format, terms);
                const room = rooms[m.conversationId];
                return (
                  <li key={m.id} className="connect-search-hit">
                    <p>
                      {snippet.clippedStart && '… '}
                      <Highlighted segments={snippet.segments} />
                      {snippet.clippedEnd && ' …'}
                      {!snippet.segments.length && (m.hasFile ? 'Attachment' : '')}
                    </p>
                    <div className="connect-result-meta">
                      <span>
                        {room ? room.title : 'Conversation'} · {m.external ? externalAuthorName(m.external) : attributedAuthor(personName(m.senderId), m.automation)} ·{' '}
                        {new Date(m.createdAt).toLocaleString()}
                        {m.revision > 1 ? ' · edited' : ''}
                      </span>
                      <Button
                        type="button"
                        className="button button-secondary button-small"
                        onClick={() => select(m.conversationId, m.id)}
                      >
                        Open message
                      </Button>
                    </div>
                  </li>
                );
              })}
            {mode === 'rooms' &&
              roomHits.map((r) => (
                <li key={r.id}>
                  <p>
                    {r.icon ? r.icon + ' ' : ''}
                    {r.title}
                  </p>
                  <div className="connect-result-meta">
                    <span>
                      {r.kind === 'channel' ? (r.public ? 'Public channel' : 'Private channel') : r.kind === 'dm' ? 'Direct message' : 'Group'}
                      {r.archived ? ' · archived' : ''}
                      {r.joined ? ' · joined' : ' · not joined'}
                      {r.topic ? ' · ' + r.topic : ''}
                    </span>
                    <Button
                      type="button"
                      className="button button-secondary button-small"
                      onClick={() => select(r.id, '')}
                    >
                      Open room
                    </Button>
                  </div>
                </li>
              ))}
            {mode === 'people' &&
              people.map((p) => (
                <li key={p.id}>
                  <p>{p.name}</p>
                  <div className="connect-result-meta">
                    <span>{p.title || 'Company member'}</span>
                    <Button
                      type="button"
                      className="button button-secondary button-small"
                      onClick={() => {
                        const text = `from:"${p.name}"`;
                        setScope('messages');
                        setQ(text);
                        void searchMessages(current(text));
                      }}
                    >
                      Find their messages
                    </Button>
                  </div>
                </li>
              ))}
            {(mode === 'saved' || mode === 'pins') &&
              results.map((m) => (
                <li key={m.id}>
                  <p>{m.body}</p>
                  <div className="connect-result-meta">
                    <span>
                      {m.external ? externalAuthorName(m.external) : attributedAuthor(personName(m.senderId), m.automation)} · Revision {m.revision}
                    </span>
                    {reminders[m.id] && (
                      <Badge
                        className={
                          'pill ' +
                          (Date.parse(reminders[m.id]) <= Date.now() ? 'pill-red' : 'pill-orange')
                        }
                      >
                        {Date.parse(reminders[m.id]) <= Date.now() ? 'Reminder due' : 'Remind at'}{' '}
                        {new Date(reminders[m.id]).toLocaleString()}
                      </Badge>
                    )}
                    <Button
                      type="button"
                      className="button button-secondary button-small"
                      onClick={() => select(m.conversationId, m.id)}
                    >
                      Open conversation
                    </Button>
                  </div>
                </li>
              ))}
          </ul>
          {next && asked && (
            <Button
              type="button"
              className="button button-secondary button-small"
              disabled={busy}
              onClick={() =>
                mode === 'search'
                  ? void searchMessages(asked, next)
                  : void searchDirectory(mode as 'rooms' | 'people', asked.text, next)
              }
            >
              {busy ? 'Loading…' : 'Load more'}
            </Button>
          )}
          {shown === 0 && !busy && (
            <p className="connect-results-empty">
              {mode === 'rooms' ? 'No rooms you can see match.' : mode === 'people' ? 'No people match.' : 'No accessible messages.'}
            </p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="connect-error">
          {error}
        </p>
      )}
    </section>
  );
}
