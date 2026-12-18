import { attributedAuthor } from '../../../shared/communication/attribution';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { useEffect, useId, useRef, useState, useEffectEvent } from 'react';
import { BarChart3, Bookmark, ChevronDown, Pin, Search } from 'lucide-react';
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
import './DailyTools.css';

type Scope = 'messages' | 'rooms' | 'people';

const EMPTY_RESULT_TITLES: Record<string, string> = {
  saved: 'No saved messages yet',
  pins: 'No pinned messages',
  rooms: 'No rooms match',
  people: 'No people match',
};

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
  const [loadingCollection, setLoadingCollection] = useState(!!initialMode);
  const [attention, setAttention] = useState<Record<string, number>>({});
  const request = useRef(0);
  const recentKey = recentSearchKey({ companyId: data.company?.id ?? '', userId: data.me?.id ?? '' });
  const [recent, setRecent] = useState<string[]>(() => recentSearches(recentKey));
  const people$ = data.people ?? [];
  const fieldId = useId();
  const savedFirst = initialMode === 'saved';

  async function load(kind: string, background = false) {
    const id = ++request.current;
    if (!background) {
      setBusy(false);
      setLoadingCollection(true);
      setError('');
    }
    try {
      const path = kind === 'pins' ? `/conversations/${conversation}/pins` : '/communication/saved';
      const result = await command<{ messages: Message[]; reminders?: Record<string, string> }>(
        path,
        undefined,
        'GET',
      );
      if (id !== request.current) return;
      setResults(result.messages);
      setReminders(result.reminders ?? {});
      setNext('');
      setMode(kind);
    } catch (e) {
      if (id !== request.current || background) return;
      setResults([]);
      setReminders({});
      setError((e as Error).message);
    } finally {
      if (id === request.current && !background) setLoadingCollection(false);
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
    if (!background) setLoadingCollection(false);
    const { text, fileOnly, thisRoom, fromDay, toDay } = search;
    if (!cursor && !background) setAsked(search);
    const parsed = parseSearchQuery(text);
    if (fileOnly) parsed.hasFile = true;
    // The controls below the field are filters too.
    if (fileOnly || (thisRoom && conversation) || fromDay || toDay)
      parsed.problems = parsed.problems.filter((p) => !p.startsWith('Enter words'));
    if (parsed.problems.length) {
      if (!background) setBusy(false);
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
    setLoadingCollection(false);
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
    if (busy || loadingCollection) return;
    if (mode === 'saved' || mode === 'pins') void load(mode, true);
    // Only an unpaged result list is refreshed, so loaded pages never jump.
    else if (mode === 'search' && asked && hits.length <= 20 && !next) void searchMessages(asked, '', true);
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
    setBusy(false);
    setLoadingCollection(false);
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
  const savedSelected = mode === 'saved' || (savedFirst && loadingCollection && !mode);
  const placeholder =
    scope === 'messages'
      ? 'Words, from:@name, in:#room, has:file, after:2026-01-31…'
      : scope === 'rooms'
        ? 'Room name or topic…'
        : 'Name…';
  const searchControls = (
    <div className="connect-message-search">
      <div className="connect-message-toolbar" role="group" aria-label="Search for">
        {(['messages', 'rooms', 'people'] as const).map((s) => (
          <Button
            key={s}
            type="button"
            variant={scope === s ? 'secondary' : 'ghost'}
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
        className="connect-message-search"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="connect-message-search-row">
          <Field>
            <FieldLabel htmlFor={fieldId}>
              {scope === 'messages' ? 'Search authorized messages' : scope === 'rooms' ? 'Find rooms' : 'Find people'}
            </FieldLabel>
            <div className="connect-message-search-input">
              <Search size={16} aria-hidden="true" />
              <Input
                id={fieldId}
                value={q}
                maxLength={400}
                placeholder={placeholder}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
          </Field>
          <Button
            type="submit"
            variant="default"
            className="connect-message-search-submit"
            disabled={busy || (scope === 'messages' && !q.trim() && !fileOnly && !thisRoom && !fromDay && !toDay)}
          >
            Search
          </Button>
        </div>
        {scope === 'messages' && (
          <div className="connect-message-filters" role="group" aria-label="Message filters">
            <div className="connect-message-checks">
              <Field orientation="horizontal">
                <Checkbox
                  id={`${fieldId}-files`}
                  checked={fileOnly}
                  onCheckedChange={(value) => setFileOnly(value === true)}
                />
                <FieldLabel htmlFor={`${fieldId}-files`}>With files</FieldLabel>
              </Field>
              {conversation && (
                <Field orientation="horizontal">
                  <Checkbox
                    id={`${fieldId}-room`}
                    checked={thisRoom}
                    onCheckedChange={(value) => setThisRoom(value === true)}
                  />
                  <FieldLabel htmlFor={`${fieldId}-room`}>In this conversation</FieldLabel>
                </Field>
              )}
            </div>
            <div className="connect-message-dates">
              <Field>
                <FieldLabel htmlFor={`${fieldId}-from`}>From</FieldLabel>
                <Input
                  id={`${fieldId}-from`}
                  type="date"
                  value={fromDay}
                  onChange={(e) => setFromDay(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${fieldId}-to`}>To</FieldLabel>
                <Input
                  id={`${fieldId}-to`}
                  type="date"
                  value={toDay}
                  onChange={(e) => setToDay(e.target.value)}
                />
              </Field>
            </div>
          </div>
        )}
      </FieldGroup>
      {scope === 'messages' && !mode && recent.length > 0 && (
        <div className="connect-message-toolbar" role="group" aria-label="Recent searches">
          <span className="connect-message-hint">Recent searches</span>
          {recent.map((r) => (
            <Button
              key={r}
              type="button"
              variant="ghost"
              onClick={() => {
                setQ(r);
                void searchMessages(current(r));
              }}
            >
              <span className="truncate">{r}</span>
            </Button>
          ))}
        </div>
      )}
    </div>
  );
  return (
    <section className="connect-message-tools" aria-label="Find and save communication">
      {!savedFirst && searchControls}
      <div className="connect-message-toolbar" role="group" aria-label="Message collections">
        <Button
          type="button"
          variant={savedSelected ? 'secondary' : 'outline'}
          aria-pressed={savedSelected}
          onClick={() => void load('saved')}
        >
          <Bookmark size={14} aria-hidden="true" />
          Saved and reminders
        </Button>
        <Button
          type="button"
          variant={mode === 'pins' ? 'secondary' : 'outline'}
          aria-pressed={mode === 'pins'}
          disabled={!conversation}
          onClick={() => void load('pins')}
        >
          <Pin size={14} aria-hidden="true" />
          Pinned messages
        </Button>
        <Button
          type="button"
          variant="outline"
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
          <Badge variant="outline">Unread count unavailable</Badge>
        )}
        {conversation && !!unread && (
          <Badge variant="secondary">
            {unread} unread here
          </Badge>
        )}
      </div>
      {savedFirst && (
        <Collapsible className="connect-message-disclosure">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" className="connect-message-disclosure-trigger">
              <Search size={16} aria-hidden="true" />
              Search messages
              <ChevronDown size={16} aria-hidden="true" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="connect-message-disclosure-content">
            {searchControls}
          </CollapsibleContent>
        </Collapsible>
      )}
      {briefing && (
        <div className="connect-message-briefing">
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
      {(busy || loadingCollection) && (
        <p className="connect-message-hint" role="status">
          {busy ? 'Searching…' : 'Loading messages…'}
        </p>
      )}
      <FieldError>{error}</FieldError>
      {mode && (
        <div className="connect-message-results">
          <header>
            <h3 aria-label={`${heading}: ${shown}${next ? ' shown, more available' : ''} ${shown === 1 ? noun : noun === 'person' ? 'people' : noun + 's'}`}>
              {heading}
              <Badge variant="secondary" aria-hidden="true">{next ? `${shown}+` : shown}</Badge>
            </h3>
            <Button type="button" variant="ghost" onClick={close}>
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
                    <div className="connect-message-result-meta">
                      <span>
                        {room ? room.title : 'Conversation'} · {m.external ? externalAuthorName(m.external) : attributedAuthor(personName(m.senderId), m.automation)} ·{' '}
                        {new Date(m.createdAt).toLocaleString()}
                        {m.revision > 1 ? ' · edited' : ''}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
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
                  <div className="connect-message-result-meta">
                    <span>
                      {r.kind === 'channel' ? (r.public ? 'Public channel' : 'Private channel') : r.kind === 'dm' ? 'Direct message' : 'Group'}
                      {r.archived ? ' · archived' : ''}
                      {r.joined ? ' · joined' : ' · not joined'}
                      {r.topic ? ' · ' + r.topic : ''}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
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
                  <div className="connect-message-result-meta">
                    <span>{p.title || 'Company member'}</span>
                    <Button
                      type="button"
                      variant="outline"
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
                  <div className="connect-message-result-meta">
                    <span>
                      {m.external ? externalAuthorName(m.external) : attributedAuthor(personName(m.senderId), m.automation)} · Revision {m.revision}
                    </span>
                    {reminders[m.id] && (
                      <Badge
                        variant={Date.parse(reminders[m.id]) <= Date.now() ? 'destructive' : 'secondary'}
                      >
                        {Date.parse(reminders[m.id]) <= Date.now() ? 'Reminder due' : 'Remind at'}{' '}
                        {new Date(reminders[m.id]).toLocaleString()}
                      </Badge>
                    )}
                    <Button
                      type="button"
                      variant="outline"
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
              variant="outline"
              className="connect-message-load-more"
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
          {shown === 0 && !busy && !loadingCollection && (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  {mode === 'saved' && <Bookmark aria-hidden="true" />}
                  {mode === 'pins' && <Pin aria-hidden="true" />}
                  {mode !== 'saved' && mode !== 'pins' && <Search aria-hidden="true" />}
                </EmptyMedia>
                <EmptyTitle>{EMPTY_RESULT_TITLES[mode] ?? 'No accessible messages.'}</EmptyTitle>
                {mode === 'saved' && (
                  <EmptyDescription>Save a message from its conversation to find it here.</EmptyDescription>
                )}
              </EmptyHeader>
            </Empty>
          )}
        </div>
      )}
    </section>
  );
}
