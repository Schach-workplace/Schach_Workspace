// M7-T11.3 (G-CHAT-C25): one search for chats, messages and people. A filter leaves only messages.
import { useState } from "react";
import {
  recentSearchKey,
  recentSearches,
  rememberSearch,
  type SearchRoom,
} from "../../../../../shared/communication/search";
import { client } from "../../../client";
import { useSearch, type SearchPart } from "../../search/useSearch";
import { chatsByName, type AnyChat } from "./chatRows";
import { messageFilterCount, messageQuestion, noMessageFilters, type MessageFilters } from "./messageFilters";
import { useFilteredMessages } from "./useFilteredMessages";

export type ListSearchInput = {
  company: string;
  userId: string;
  policyEpoch: number;
  online: boolean; // false: only the names of the chats on the phone are searched
  people: readonly { id: string; name: string }[];
  chats: readonly AnyChat[]; // the chats that are on the phone
  startChat?: string; // search in this chat only
};

export function useListSearch({ company, userId, policyEpoch, online, people, chats, startChat = "" }: ListSearchInput) {
  const [filters, setFilters] = useState<MessageFilters>({ ...noMessageFilters, chatId: startChat });
  // "Search in chat" can open this page again with another chat
  const [started, setStarted] = useState(startChat);
  if (started !== startChat) {
    setStarted(startChat);
    if (startChat) setFilters({ ...noMessageFilters, chatId: startChat });
  }
  const filterCount = messageFilterCount(filters);
  const filtered = filterCount > 0;
  const search = useSearch({
    company, userId, policyEpoch, people, tasks: [], projects: [], online: online && !filtered,
  });
  const { text, setText, query, problem, groups } = search;
  const scope = JSON.stringify([client.endpoint, company, userId, policyEpoch]);
  const chosen = useFilteredMessages(
    company,
    online && filtered && !problem ? scope : "",
    messageQuestion(query, filters, people),
  );

  // Chats on the phone stand first: the server does not know the name of a chat with one person
  const mine: AnyChat[] = filtered || problem ? [] : chatsByName(chats, query, people);
  const known = new Set(mine.map(({ id }) => id));
  const others = (rooms: readonly SearchRoom[]) => rooms.filter(({ id }) => !known.has(id));
  const { chats: server } = groups;
  const chatResults: SearchPart<AnyChat> = !mine.length
    ? server
    : server.state === "failed"
      ? { state: "ready", items: mine, rows: mine, hasNext: false, busy: false, hint: "", retry: server.retry }
      : { ...server, state: "ready", items: [...mine, ...others(server.items)], rows: [...mine, ...others(server.rows)] };
  const messages = filtered ? chosen : groups.messages;
  const parts = [chatResults, messages, groups.people, ...(mine.length ? [server] : [])];

  const wordsKey = recentSearchKey({ serverOrigin: client.endpoint, companyId: company, userId });
  return {
    text,
    setText,
    /** The words without the spaces around them. */
    query,
    filters,
    setFilters,
    filterCount,
    /** The results stand in place of the list. */
    active: !!query || filtered,
    clear: () => {
      setText("");
      setFilters(noMessageFilters);
    },
    problem: problem ? "Use up to 8 words." : "",
    chats: chatResults,
    /** Chats of the phone were found, but the server could not be asked for more. */
    otherChats: mine.length && server.state === "failed" ? server : null,
    messages,
    people: groups.people,
    loading: parts.some(({ state }) => state === "loading"),
    failed: parts.some(({ state }) => state === "failed"),
    found: chatResults.items.length + messages.items.length + groups.people.items.length,
    recent: recentSearches(wordsKey),
    /** Called when the person opens a result or presses the search key. */
    remember: () => {
      if (query) rememberSearch(wordsKey, query);
    },
  };
}
