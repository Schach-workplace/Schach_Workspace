// Connect 2.0 T023: search and discovery, shared by the web and native
// clients.
//
// The server indexes the WORDS of a message's plain text (messagePlainText,
// never markup): lowercased runs of letters, combining marks and digits. A
// query word matches a message word it starts (prefix), a one-character
// word only a whole word, and every word of the query must match. The same
// word rule is used here to highlight matches, so what is highlighted is what
// matched. Highlights are returned as text segments; each client renders
// them as its own text elements (React elements, nested native Text), never
// as HTML.
//
// Endpoints (server: backend/platform/communication_search.go):
//   GET /companies/{cid}/connect/v2/search/messages?q=&sender=&room=&from=&to=&hasFile=&limit=&cursor=
//   GET /companies/{cid}/connect/v2/search/rooms?q=&limit=&cursor=
//   GET /companies/{cid}/connect/v2/search/people?q=&limit=&cursor=
// Cursors are opaque and signed; a 409 refetch_required means "start the
// search again". Responses carry no totals.
import type { MessageAutomation } from "./attribution";
import type { ExternalAuthor } from "./externalChannels";
import { messagePlainText } from "./richText";

export const SEARCH_LIMITS = Object.freeze({
  /** Characters in a query (server: searchMaxQuery). */
  maxQuery: 200,
  /** Distinct words in a query (server: searchMaxTerms). */
  maxTerms: 8,
  /** Characters of one word (server: searchMaxTermRunes). */
  maxTermLength: 100,
  pageSize: 20,
  maxPageSize: 50,
  /** Characters of plain text around the first match in a snippet. */
  snippetLength: 160,
  /** Recent searches kept per company and user, in memory only. */
  recentSearches: 8,
});

const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;
const WORDS = /[\p{L}\p{M}\p{N}]+/gu;

/** The lowercased words of a text, by the server's rule. */
export function searchTokens(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(WORDS)) {
    const chars = Array.from(match[0]);
    const word = chars.length > SEARCH_LIMITS.maxTermLength ? chars.slice(0, SEARCH_LIMITS.maxTermLength).join("") : match[0];
    out.push(word.toLowerCase());
  }
  return out;
}

/** The indexed words of a message body, as the server stores them. */
export function messageSearchWords(body: string, format = ""): string {
  return searchTokens(messagePlainText(body, { format })).join(" ");
}

/** Distinct query words, in order. */
export function searchTerms(text: string): string[] {
  return [...new Set(searchTokens(text))];
}

// ---------------------------------------------------------------------------
// Query parsing: words plus filters typed inline.
//   from:@name  from:name    sender (a person's name, resolved by the client)
//   in:#room    in:room      room (a room title, resolved by the client)
//   has:file                 messages with attachments
//   on:YYYY-MM-DD            that local day
//   after:YYYY-MM-DD         after that local day
//   before:YYYY-MM-DD        before that local day
// Quotes group a multi-word name: from:"Ana Lima".

export interface ParsedSearch {
  /** The words to search for, without the filters. */
  text: string;
  terms: string[];
  from?: string;
  in?: string;
  hasFile: boolean;
  on?: string;
  after?: string;
  before?: string;
  /** Human-readable problems; the query is not sent while any exist. */
  problems: string[];
}

const TOKEN = /(\w+):(?:"([^"]*)"|(\S+))|"([^"]*)"|(\S+)/gu;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function validDay(value: string): boolean {
  const m = DAY.exec(value);
  if (!m) return false;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return date.getFullYear() === Number(m[1]) && date.getMonth() === Number(m[2]) - 1 && date.getDate() === Number(m[3]);
}

export function parseSearchQuery(input: string): ParsedSearch {
  const out: ParsedSearch = { text: "", terms: [], hasFile: false, problems: [] };
  const words: string[] = [];
  const source = input.length > SEARCH_LIMITS.maxQuery * 2 ? input.slice(0, SEARCH_LIMITS.maxQuery * 2) : input;
  for (const match of source.matchAll(TOKEN)) {
    const [whole, key, quoted, bare, phrase, word] = match;
    if (key !== undefined) {
      const value = (quoted ?? bare ?? "").trim();
      switch (key.toLowerCase()) {
        case "from":
          out.from = value.replace(/^@/, "");
          continue;
        case "in":
          out.in = value.replace(/^#/, "");
          continue;
        case "has":
          if (value.toLowerCase() === "file" || value.toLowerCase() === "files") out.hasFile = true;
          else out.problems.push(`Unknown filter has:${value}. Use has:file.`);
          continue;
        case "on":
        case "after":
        case "before":
          if (!validDay(value)) {
            out.problems.push(`Use a date like 2026-01-31 for ${key.toLowerCase()}:.`);
            continue;
          }
          out[key.toLowerCase() as "on" | "after" | "before"] = value;
          continue;
        default:
          words.push(whole);
          continue;
      }
    }
    words.push(phrase ?? word ?? whole);
  }
  out.text = words.join(" ").trim();
  out.terms = searchTerms(out.text);
  if (out.text.length > SEARCH_LIMITS.maxQuery) out.problems.push("Search text can have at most 200 characters.");
  if (out.terms.length > SEARCH_LIMITS.maxTerms) out.problems.push("Search for at most 8 words at a time.");
  if (!out.terms.length && !out.from && !out.in && !out.hasFile && !out.on && !out.after && !out.before && !out.problems.length)
    out.problems.push("Enter words to search for or choose a filter.");
  return out;
}

/** Start of a local calendar day as an RFC 3339 instant. */
export function localDayStart(day: string, addDays = 0): string {
  const m = DAY.exec(day)!;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + addDays).toISOString();
}

export interface MessageSearchQuery {
  q?: string;
  senderId?: string;
  roomId?: string;
  /** Inclusive start instant (RFC 3339). */
  from?: string;
  /** Exclusive end instant (RFC 3339). */
  to?: string;
  hasFile?: boolean;
  limit?: number;
  cursor?: string;
}

/**
 * The request for a parsed query, once the client resolved the person and
 * room names to IDs (resolveByName). Local days become instants.
 */
export function messageSearchQuery(
  parsed: ParsedSearch,
  ids: { senderId?: string; roomId?: string } = {},
): MessageSearchQuery {
  const query: MessageSearchQuery = { q: parsed.text || undefined, senderId: ids.senderId, roomId: ids.roomId };
  if (parsed.hasFile) query.hasFile = true;
  if (parsed.on) {
    query.from = localDayStart(parsed.on);
    query.to = localDayStart(parsed.on, 1);
  }
  if (parsed.after) query.from = localDayStart(parsed.after, 1);
  if (parsed.before) query.to = localDayStart(parsed.before);
  return query;
}

/** The query string (without "?") of a message search request. */
export function messageSearchParams(query: MessageSearchQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.senderId) params.set("sender", query.senderId);
  if (query.roomId) params.set("room", query.roomId);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.hasFile) params.set("hasFile", "true");
  if (query.limit) params.set("limit", String(Math.min(Math.max(1, query.limit), SEARCH_LIMITS.maxPageSize)));
  if (query.cursor) params.set("cursor", query.cursor);
  return params.toString();
}

/** The query string of a room or people search. */
export function directorySearchParams(q: string, cursor?: string, limit?: number): string {
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (limit) params.set("limit", String(Math.min(Math.max(1, limit), SEARCH_LIMITS.maxPageSize)));
  if (cursor) params.set("cursor", cursor);
  return params.toString();
}

/**
 * Resolves a typed name to one item: an exact (case-insensitive) name first,
 * else the only item whose name starts with it. Ambiguous or unknown names
 * resolve to nothing, so the caller can say so instead of guessing.
 */
export function resolveByName<T extends { id: string }>(
  name: string | undefined,
  items: readonly T[],
  nameOf: (item: T) => string,
): T | undefined {
  const wanted = (name ?? "").trim().toLowerCase();
  if (!wanted) return undefined;
  const exact = items.filter((item) => nameOf(item).trim().toLowerCase() === wanted);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return undefined;
  const prefix = items.filter((item) => nameOf(item).trim().toLowerCase().startsWith(wanted));
  return prefix.length === 1 ? prefix[0] : undefined;
}

// ---------------------------------------------------------------------------
// Results

export interface MessageSearchHit {
  id: string;
  conversationId: string;
  senderId: string;
  /** T050: set when a workflow posted the message (its publisher is the sender). */
  automation?: MessageAutomation;
  sequence: number;
  revision: number;
  body: string;
  format?: string;
  mentionIds: string[];
  mentionAll: boolean;
  replyToId?: string;
  hasFile: boolean;
  createdAt: string;
  updatedAt: string;
  /** T052: the author is an external guest, not a company member. */
  external?: ExternalAuthor;
}

export interface SearchRoom {
  id: string;
  title: string;
  kind: string;
  public: boolean;
  archived: boolean;
  topic?: string;
  icon?: string;
  spaceId?: string;
  joined: boolean;
}

export interface SearchPerson {
  id: string;
  name: string;
  title?: string;
}

/**
 * One page of message results. The server does not echo the query: clients
 * highlight with searchTerms of the text they sent.
 */
export interface MessageSearchPage {
  results: MessageSearchHit[];
  rooms: SearchRoom[];
  nextCursor?: string;
}

/** Appends a page, keeping the first copy of any repeated result. */
export function mergeSearchPage<T extends { id: string }>(previous: readonly T[], page: readonly T[]): T[] {
  const seen = new Set(previous.map((item) => item.id));
  return [...previous, ...page.filter((item) => !seen.has(item.id) && (seen.add(item.id), true))];
}

/** True for a 409 refetch_required answer: start the search again. */
export function searchRestartRequired(error: unknown): boolean {
  const e = error as { status?: number; code?: string } | null;
  return !!e && (e.status === 409 || e.code === "refetch_required");
}

// ---------------------------------------------------------------------------
// Highlighting and snippets

export interface TextSegment {
  text: string;
  match: boolean;
}

/**
 * Splits text into plain and matching segments: the part of each word that a
 * query term starts (one-character terms only whole words). Joining the
 * segments' text gives the input back unchanged.
 */
export function highlightSegments(text: string, terms: readonly string[]): TextSegment[] {
  const wanted = terms.map((t) => t.toLowerCase()).filter(Boolean);
  const out: TextSegment[] = [];
  const push = (value: string, match: boolean) => {
    if (!value) return;
    const last = out[out.length - 1];
    if (last && last.match === match) last.text += value;
    else out.push({ text: value, match });
  };
  let cursor = 0;
  for (const found of text.matchAll(WORDS)) {
    const word = found[0];
    const start = found.index ?? 0;
    const lower = word.toLowerCase();
    let length = 0;
    for (const term of wanted) {
      const termChars = Array.from(term).length;
      const whole = termChars === 1;
      if (whole ? lower === term : lower.startsWith(term)) {
        // Map the matched lowercase prefix back onto the original word.
        const chars = Array.from(word);
        let taken = 0;
        let lowered = "";
        while (taken < chars.length && lowered.length < term.length) lowered += chars[taken++].toLowerCase();
        length = Math.max(length, chars.slice(0, taken).join("").length);
      }
    }
    push(text.slice(cursor, start), false);
    push(word.slice(0, length), true);
    push(word.slice(length), false);
    cursor = start + word.length;
  }
  push(text.slice(cursor), false);
  return out;
}

export interface SearchSnippet {
  segments: TextSegment[];
  /** True when text before / after the window was left out. */
  clippedStart: boolean;
  clippedEnd: boolean;
}

/**
 * A one-line plain-text window of a message around its first match, with the
 * matches marked. Markup never reaches the snippet: the body goes through
 * messagePlainText first.
 */
export function searchSnippet(
  body: string,
  format: string | undefined,
  terms: readonly string[],
  length = SEARCH_LIMITS.snippetLength,
): SearchSnippet {
  const plain = messagePlainText(body, { format: format ?? "" }).replace(/\s+/g, " ").trim();
  if (plain.length <= length) return { segments: highlightSegments(plain, terms), clippedStart: false, clippedEnd: false };
  const first = highlightSegments(plain, terms);
  let offset = 0;
  let at = -1;
  for (const segment of first) {
    if (segment.match) {
      at = offset;
      break;
    }
    offset += segment.text.length;
  }
  let start = at < 0 ? 0 : Math.max(0, at - Math.floor(length / 3));
  let end = Math.min(plain.length, start + length);
  start = Math.max(0, end - length);
  // Do not cut a word or a surrogate pair at either edge.
  while (start > 0 && WORD_CHAR.test(plain[start - 1] ?? "") && WORD_CHAR.test(plain[start] ?? "")) start++;
  while (end < plain.length && WORD_CHAR.test(plain[end - 1] ?? "") && WORD_CHAR.test(plain[end] ?? "")) end--;
  const low = (i: number) => {
    const c = plain.charCodeAt(i);
    return c >= 0xdc00 && c <= 0xdfff;
  };
  if (start > 0 && low(start)) start++;
  if (end < plain.length && low(end)) end--;
  if (end <= start) end = Math.min(plain.length, start + length);
  const window = plain.slice(start, end).trim();
  return { segments: highlightSegments(window, terms), clippedStart: start > 0, clippedEnd: end < plain.length };
}

// ---------------------------------------------------------------------------
// Recent searches: in memory, per server, company and user. Registered with
// the scope reset registry as "recent_searches" (scopeStores.ts), so logout,
// a company switch or a denial forgets them.

const recent = new Map<string, string[]>();

export function recentSearchKey(scope: { serverOrigin?: string; companyId: string; userId: string }): string {
  return [scope.serverOrigin ?? "", scope.companyId, scope.userId].join("\u001f");
}

export function rememberSearch(key: string, query: string): string[] {
  const value = query.trim();
  if (!value) return recentSearches(key);
  const list = [value, ...(recent.get(key) ?? []).filter((item) => item !== value)].slice(0, SEARCH_LIMITS.recentSearches);
  recent.set(key, list);
  return [...list];
}

export function recentSearches(key: string): string[] {
  return [...(recent.get(key) ?? [])];
}

export function clearRecentSearches(): void {
  recent.clear();
}

export function recentSearchCount(): number {
  return recent.size;
}
