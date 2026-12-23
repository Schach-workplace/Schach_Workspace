// Connect 2.0 T023: native search requests. Uses the paginated v2 search
// and falls back to the legacy endpoint (first 100 results, words only) when
// an older server has no v2 route, so a new build keeps working against an
// older server. Filters that the legacy endpoint cannot apply are refused
// there instead of being silently dropped.
import {
  directorySearchParams,
  messageSearchParams,
  messageSearchQuery,
  parseSearchQuery,
  resolveByName,
  searchRestartRequired,
  type MessageSearchHit,
  type MessageSearchPage,
  type SearchPerson,
  type SearchRoom,
} from "../../shared/communication/search";

export interface SearchTransport {
  /** v2 search (client.requestSearch: a route-less 404 does not end access). */
  search<T>(path: string): Promise<T>;
  /** Any other company read (client.request). */
  request<T>(path: string): Promise<T>;
}

/** An older server: 404 without an error code (no route). */
export function missingRoute(error: unknown): boolean {
  const e = error as { status?: number; code?: string } | null;
  return !!e && e.status === 404 && !e.code;
}

export interface NativeSearchPage extends MessageSearchPage {
  /** True when the answer came from the legacy endpoint (no paging). */
  legacy?: boolean;
  /** True when a stale cursor was answered with a fresh first page. */
  restarted?: boolean;
}

/**
 * One page of message results for typed text (inline filters included).
 * people resolves from:@name; options.roomId limits the search to an open
 * conversation unless the text names one with in:#room. A 409 on a later
 * page starts over once.
 */
export async function searchMessagesPage(
  transport: SearchTransport,
  company: string,
  text: string,
  people: readonly { id: string; name: string }[],
  cursor = "",
  options: { roomId?: string } = {},
): Promise<NativeSearchPage> {
  const parsed = parseSearchQuery(text);
  if (parsed.problems.length) throw Error(parsed.problems[0]);
  const root = `/companies/${encodeURIComponent(company)}`;
  const sender = parsed.from ? resolveByName(parsed.from, people, (p) => p.name) : undefined;
  if (parsed.from && !sender) throw Error(`No single person matches “${parsed.from}”.`);
  try {
    let roomId = options.roomId || undefined;
    if (parsed.in) {
      const found = await transport.search<{ rooms: SearchRoom[] }>(
        `${root}/connect/v2/search/rooms?${directorySearchParams(parsed.in)}`,
      );
      const room = resolveByName(parsed.in, found.rooms, (r) => r.title);
      if (!room)
        throw Error(found.rooms.length > 1 ? `More than one chat fits “${parsed.in}”.` : `No chat fits “${parsed.in}”.`);
      roomId = room.id;
    }
    const query = messageSearchQuery(parsed, { senderId: sender?.id, roomId });
    const path = (c: string) => `${root}/connect/v2/search/messages?${messageSearchParams({ ...query, cursor: c || undefined })}`;
    try {
      return await transport.search<MessageSearchPage>(path(cursor));
    } catch (e) {
      if (!cursor || !searchRestartRequired(e)) throw e;
      return { ...(await transport.search<MessageSearchPage>(path(""))), restarted: true };
    }
  } catch (e) {
    if (!missingRoute(e)) throw e;
    if (options.roomId || parsed.from || parsed.in || parsed.hasFile || parsed.on || parsed.after || parsed.before)
      throw Error("This server supports word search only. Remove the filters and try again.");
    const legacy = await transport.request<{ messages: Array<Partial<MessageSearchHit> & { id: string; conversationId: string; body: string }> }>(
      `${root}/communication/search?q=${encodeURIComponent(parsed.text)}`,
    );
    return {
      legacy: true,
      rooms: [],
      results: legacy.messages.map((m) => ({
        senderId: "",
        sequence: 0,
        revision: 1,
        mentionIds: [],
        mentionAll: false,
        hasFile: false,
        createdAt: "",
        updatedAt: "",
        ...m,
      })) as MessageSearchHit[],
    };
  }
}

/** One page of room discovery or people search. */
export async function searchDirectoryPage<K extends "rooms" | "people">(
  transport: SearchTransport,
  company: string,
  kind: K,
  text: string,
  cursor = "",
): Promise<{ items: K extends "rooms" ? SearchRoom[] : SearchPerson[]; nextCursor?: string; restarted?: boolean }> {
  const path = (c: string) =>
    `/companies/${encodeURIComponent(company)}/connect/v2/search/${kind}?${directorySearchParams(text, c || undefined)}`;
  let page: { rooms?: SearchRoom[]; people?: SearchPerson[]; nextCursor?: string };
  let restarted = false;
  try {
    page = await transport.search(path(cursor));
  } catch (e) {
    if (!cursor || !searchRestartRequired(e)) throw e;
    page = await transport.search(path(""));
    restarted = true;
  }
  return {
    items: ((kind === "rooms" ? page.rooms : page.people) ?? []) as never,
    nextCursor: page.nextCursor,
    ...(restarted ? { restarted } : {}),
  };
}
