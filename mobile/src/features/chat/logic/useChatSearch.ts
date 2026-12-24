// M7-T02.4: finds messages, chats and people, and lists saved and pinned messages. The words can hold
// from:, in:, has:file, on:, after: and before:. An old answer never replaces a newer one, and results that
// may not be visible any more are not kept.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { MessageAutomation } from "../../../../../shared/communication/attribution";
import {
  mergeSearchPage,
  parseSearchQuery,
  recentSearches,
  recentSearchKey,
  rememberSearch,
  SEARCH_LIMITS,
  searchTerms,
  type MessageSearchHit,
  type SearchPerson,
  type SearchRoom,
} from "../../../../../shared/communication/search";
import { client } from "../../../client";
import { searchDirectoryPage, searchMessagesPage, type SearchTransport } from "../../../searchClient";
import type { useWorkspace } from "../../shell/WorkspaceProvider";

export type SearchMode = "messages" | "rooms" | "people";
/** A saved or pinned message. */
export type ListedMessage = { id: string; body: string; conversationId: string; automation?: MessageAutomation };
export type ChatSearchWorkspace = Pick<ReturnType<typeof useWorkspace>, "company" | "session" | "work">;

/** What is on the screen is read again after this time. */
export const SEARCH_RECHECK_MS = 15000;

const transport: SearchTransport = {
  search: <T,>(path: string) => client.requestSearch<T>(path),
  request: <T,>(path: string) => client.request<T>(path),
};

/** @param conversation the open chat, for "only in this chat" and its pins; "" for none. */
export function useChatSearch(w: ChatSearchWorkspace, conversation = "") {
  const people = w.work?.people ?? [];
  const [text, setText] = useState("");
  const [mode, setMode] = useState<SearchMode>("messages");
  // What the results below show: a search kind, saved items or pins.
  const [view, setView] = useState<"" | SearchMode | "saved" | "pins">("");
  const [asked, setAsked] = useState("");
  const [onlyHere, setOnlyHere] = useState(false);
  const [rows, setRows] = useState<ListedMessage[]>([]);
  const [hits, setHits] = useState<MessageSearchHit[]>([]);
  const [rooms, setRooms] = useState<SearchRoom[]>([]);
  const [found, setFound] = useState<SearchPerson[]>([]);
  const [next, setNext] = useState("");
  const [terms, setTerms] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(false);
  const sequence = useRef(0);
  const pages = useRef(0);
  const retry = useRef<() => void>(() => {});
  // Recent searches live in memory per server, company and user, and are
  // dropped by every scope reset ("recent_searches").
  const recentKey = recentSearchKey({
    serverOrigin: client.endpoint,
    companyId: w.company,
    userId: w.session?.user.id ?? "",
  });
  const [recent, setRecent] = useState(() => recentSearches(recentKey));

  async function guarded(
    background: boolean,
    work: (current: () => boolean) => Promise<void>,
  ) {
    const request = ++sequence.current;
    const generation = client.generation;
    const current = () =>
      request === sequence.current && generation === client.generation;
    if (!background) {
      setError("");
      setNote("");
      setSearching(true);
    }
    try {
      await work(current);
      if (current()) setError("");
    } catch (e) {
      if (!current()) return;
      // Never keep results that may no longer be visible.
      setRows([]);
      setHits([]);
      setRooms([]);
      setFound([]);
      setNext("");
      setError((e as Error).message);
    } finally {
      if (request === sequence.current) setSearching(false);
    }
  }
  function openList(kind: "saved" | "pins", background = false) {
    const path =
      kind === "saved"
        ? `/companies/${w.company}/communication/saved`
        : `/companies/${w.company}/conversations/${conversation}/pins`;
    retry.current = () => openList(kind);
    if (!background) {
      setView(kind);
      setRows([]);
    }
    void guarded(background, async (current) => {
      const v = await client.request<{ messages: ListedMessage[] }>(path);
      if (current()) setRows(v.messages);
    });
  }
  function searchFor(kind: SearchMode, words: string, cursor = "", background = false) {
    const value = words.trim();
    if (!value) return;
    // A failure clears the list, so a retry starts from the first page.
    retry.current = () => searchFor(kind, value);
    if (!cursor && !background) {
      setView(kind);
      setAsked(value);
      setHits([]);
      setRooms([]);
      setFound([]);
      setNext("");
      setRecent(rememberSearch(recentKey, value));
    }
    void guarded(background, async (current) => {
      if (kind === "messages") {
        const page = await searchMessagesPage(
          transport,
          w.company,
          value,
          people,
          cursor,
          onlyHere && conversation ? { roomId: conversation } : {},
        );
        if (!current()) return;
        const more = !!cursor && !page.restarted;
        pages.current = more ? pages.current + 1 : 1;
        setTerms(searchTerms(parseSearchQuery(value).text));
        setHits((old) => (more ? mergeSearchPage(old, page.results) : page.results));
        setNext(page.nextCursor ?? "");
        setNote(
          page.restarted
            ? "Results changed while you were reading, so the search started again."
            : page.legacy
              ? "This server shows the first 100 matches."
              : "",
        );
        return;
      }
      const page = await searchDirectoryPage(transport, w.company, kind, value, cursor);
      if (!current()) return;
      const more = !!cursor && !page.restarted;
      setTerms(searchTerms(value));
      if (kind === "rooms")
        setRooms((old) => (more ? mergeSearchPage(old, page.items as SearchRoom[]) : (page.items as SearchRoom[])));
      else
        setFound((old) => (more ? mergeSearchPage(old, page.items as SearchPerson[]) : (page.items as SearchPerson[])));
      setNext(page.nextCursor ?? "");
      if (page.restarted) setNote("Results changed while you were reading, so the search started again.");
    });
  }
  // Refresh what is on screen every 15 s so an edit, removal or lost access
  // does not leave a stale result: saved items, pins and a single page of
  // message results (later pages are kept until the next search).
  const recheck = useEffectEvent(() => {
    if (searching) return;
    if (view === "saved" || view === "pins") openList(view, true);
    else if (view === "messages" && pages.current <= 1) searchFor("messages", asked, "", true);
  });
  useEffect(() => {
    if (!view || view === "rooms" || view === "people") return;
    const timer = setInterval(() => recheck(), SEARCH_RECHECK_MS);
    return () => clearInterval(timer);
  }, [view]);
  function submit(words = text) {
    if (!words.trim() || searching) return;
    searchFor(mode, words);
  }

  const searchedKind = view === "messages" || view === "rooms" || view === "people" ? view : undefined;
  const typedWords = mode === "messages" ? parseSearchQuery(text).terms : searchTerms(text);
  return {
    text,
    setText,
    /** G-CHAT-A13: the server takes 8 different words, not more. */
    tooManyWords: typedWords.length > SEARCH_LIMITS.maxTerms,
    mode,
    setMode,
    /** What the results are; "" before the first search. */
    view,
    /** Only messages of the open chat. */
    onlyHere,
    toggleOnlyHere: () => setOnlyHere((v) => !v),
    /** Saved or pinned messages. */
    rows,
    hits,
    rooms,
    found,
    count:
      view === "messages" ? hits.length
        : view === "rooms" ? rooms.length
        : view === "people" ? found.length
        : rows.length,
    /** The words to mark in the results. */
    terms,
    /** Something to know about the results, for example that they started again. */
    note,
    error,
    searching,
    recent,
    submit,
    searchAgain: (words: string) => {
      setText(words);
      submit(words);
    },
    /** All messages of one person. */
    searchPerson: (name: string) => {
      const words = `from:"${name}"`;
      setMode("messages");
      setText(words);
      searchFor("messages", words);
    },
    openSaved: () => openList("saved"),
    openPins: () => openList("pins"),
    /** The server has more results. Saved and pinned messages come all at once. */
    hasMore: !!next && !!searchedKind,
    loadMore: () => {
      if (searchedKind && next && !searching) searchFor(searchedKind, asked, next);
    },
    retry: () => retry.current(),
  };
}
