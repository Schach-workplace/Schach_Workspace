// M7-T11.3: messages of a person, a chat or a day, or with a file. Without a filter useSearch asks for everything.
import { useFocusEffect } from "expo-router";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { mergeSearchPage } from "../../../../../shared/communication/search";
import { client } from "../../../client";
import { searchMessagesPage } from "../../../searchClient";
import { SEARCH_WAIT_MS, type FoundMessage, type SearchPart } from "../../search/useSearch";
import type { messageQuestion } from "./messageFilters";

type Answer = { key: string; state: "ready" | "failed"; items: FoundMessage[]; next: string; busy: boolean; hint: string };

/** @param scope everything else the answer depends on, such as the company; "" asks nothing. */
export function useFilteredMessages(
  company: string,
  scope: string,
  question: ReturnType<typeof messageQuestion>,
): SearchPart<FoundMessage> {
  const { text, people, roomId, hint } = question;
  const key = scope && !hint ? JSON.stringify([scope, text, roomId, people.length === 1 ? people[0].id : ""]) : "";
  const [answer, setAnswer] = useState<Answer | null>(null);
  const asked = useRef(0);
  const read = (cursor: string) =>
    searchMessagesPage(
      { search: (path) => client.requestSearch(path), request: (path) => client.request(path) },
      company, text, people, cursor, { roomId },
    );
  const latest = useRef(read);
  useLayoutEffect(() => {
    latest.current = read;
  });

  const ask = useCallback(async (cursor: string) => {
    const mine = asked.current + 1;
    asked.current = mine;
    const generation = client.generation;
    const isLast = () => mine === asked.current && generation === client.generation;
    try {
      const page = await latest.current(cursor);
      if (!isLast()) return;
      const items = page.results.map((hit) => ({ ...hit, room: page.rooms.find(({ id }) => id === hit.conversationId) }));
      setAnswer((old) => ({
        key,
        state: "ready",
        items: cursor && !page.restarted && old?.key === key ? mergeSearchPage(old.items, items) : items,
        next: page.nextCursor ?? "",
        busy: false,
        hint: "",
      }));
    } catch (error) {
      if (!isLast()) return;
      // A plain error without a status says what is wrong with the words
      const words = error instanceof Error && error.name === "Error" && !("status" in error) ? error.message : "";
      setAnswer({ key, state: "failed", items: [], next: "", busy: false, hint: words });
    }
  }, [key]);

  // On focus, so that the results are read again after a visit to one of them
  useFocusEffect(
    useCallback(() => {
      if (!key) return;
      const timer = setTimeout(() => void ask(""), SEARCH_WAIT_MS);
      return () => {
        clearTimeout(timer);
        asked.current = asked.current + 1;
      };
    }, [key, ask]),
  );

  const now = key && answer?.key === key ? answer : null;
  const items = now?.items ?? [];
  return {
    state: now ? now.state : key ? "loading" : scope && hint ? "failed" : "off",
    items,
    rows: items,
    hasNext: !!now?.next,
    busy: !!now?.busy,
    hint: now ? now.hint : hint,
    retry: () => {
      setAnswer(null);
      void ask("");
    },
    ...(now?.next
      ? {
          showMore: () => {
            if (now.busy) return;
            setAnswer({ ...now, busy: true });
            void ask(now.next);
          },
        }
      : {}),
  };
}
