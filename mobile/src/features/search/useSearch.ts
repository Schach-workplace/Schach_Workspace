// M3-T04.1 (G-AI-D01): one search. Tasks and projects are on the phone already and are searched there;
// people, chats and messages are asked from the server.
import { useFocusEffect } from "expo-router";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  mergeSearchPage,
  type MessageSearchHit,
  type SearchPerson,
  type SearchRoom,
} from "../../../../shared/communication/search";
import { client } from "../../client";
import { searchDirectoryPage, searchMessagesPage, type SearchTransport } from "../../searchClient";
import {
  FEW_ROWS,
  MORE_ROWS,
  clipSearch,
  planSearch,
  searchProjects,
  searchTasks,
  senderProblem,
  type SearchedTask,
} from "./searchRules";

/** The app waits this long after the last letter before it asks the server. */
export const SEARCH_WAIT_MS = 300;

export type SearchKind = "tasks" | "people" | "projects" | "chats" | "messages";
/** A found message with its chat. */
export type FoundMessage = MessageSearchHit & { room?: SearchRoom };

interface Page<T> { items: readonly T[]; next?: string; restarted?: boolean }

/** off: not asked. */
type State = "off" | "loading" | "ready" | "failed";
interface Group<T> {
  state: State;
  items: readonly T[];
  /** The server has more than these. */
  hasNext: boolean;
  /** The next rows are on their way. */
  busy: boolean;
  /** Why this group cannot be searched with this text. A new try does not help. */
  hint: string;
  retry: () => void;
  next: () => void;
}

/** One group of results, as a page shows it. */
export interface SearchPart<T> extends Omit<Group<T>, "next"> {
  /** The rows to show now. */
  rows: readonly T[];
  /** "See all": absent when everything is shown. */
  seeAll?: () => void;
  /** Back to the first rows. */
  seeLess?: () => void;
  showMore?: () => void;
}

const nothing = () => {};
const OFF = { state: "off", items: [], hasNext: false, busy: false, hint: "", retry: nothing, next: nothing } as const;

/** searchClient.ts says in a plain error what is wrong with the words. Every answer of the server has a status. */
const hintOf = (error: unknown) =>
  error instanceof Error && error.name === "Error" && !("status" in error) ? error.message : "";

interface Answer<T> { key: string; state: "ready" | "failed"; items: readonly T[]; next: string; busy: boolean; hint: string }

/**
 * One group that the server answers.
 *
 * @param key everything the answer depends on; "" asks nothing. An answer shows only under its own key,
 * so an old one never stands under new words.
 */
function useGroup<T extends { id: string }>(key: string, read: (cursor: string) => Promise<Page<T>>): Group<T> {
  const [answer, setAnswer] = useState<Answer<T> | null>(null);
  const asked = useRef(0);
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
      setAnswer((old) => ({
        key,
        state: "ready",
        items: cursor && !page.restarted && old?.key === key ? mergeSearchPage(old.items, page.items) : page.items,
        next: page.next ?? "",
        busy: false,
        hint: "",
      }));
    } catch (error) {
      // Results that may not be visible any more are not kept
      if (isLast()) setAnswer({ key, state: "failed", items: [], next: "", busy: false, hint: hintOf(error) });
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

  if (!key) return OFF;
  if (answer?.key !== key) return { ...OFF, state: "loading" };
  return {
    state: answer.state,
    items: answer.items,
    hasNext: !!answer.next,
    busy: answer.busy,
    hint: answer.hint,
    retry: () => {
      setAnswer(null);
      void ask("");
    },
    next: () => {
      if (answer.busy || !answer.next) return;
      setAnswer({ ...answer, busy: true });
      void ask(answer.next);
    },
  };
}

export interface SearchInput<Task, Project> {
  company: string;
  userId: string;
  policyEpoch: number;
  tasks: readonly Task[];
  projects: readonly Project[];
  /** For from:name. */
  people: readonly { id: string; name: string }[];
  /** false: only what is on the phone is searched. */
  online: boolean;
}

export function useSearch<Task extends SearchedTask, Project extends { id: string; name: string }>({
  company, userId, policyEpoch, tasks, projects, people, online,
}: SearchInput<Task, Project>) {
  const [text, setText] = useState("");
  const [opened, setOpened] = useState<{ query: string; limits: Partial<Record<SearchKind, number>> }>({
    query: "", limits: {},
  });
  const query = text.trim();
  const plan = planSearch(query);
  const sender = plan.messages ? senderProblem(query, people) : "";
  const hint = plan.hint || sender;

  const key = JSON.stringify([client.endpoint, company, userId, policyEpoch, query]);
  const transport: SearchTransport = {
    search: <T,>(path: string) => client.requestSearch<T>(path),
    request: <T,>(path: string) => client.request<T>(path),
  };
  const directoryKey = online && query && plan.directory ? key : "";
  const foundPeople = useGroup<SearchPerson>(directoryKey, async (cursor) => {
    const { items, nextCursor: next, restarted } = await searchDirectoryPage(transport, company, "people", query, cursor);
    return { items, next, restarted };
  });
  const foundChats = useGroup<SearchRoom>(directoryKey, async (cursor) => {
    const { items, nextCursor: next, restarted } = await searchDirectoryPage(transport, company, "rooms", query, cursor);
    return { items, next, restarted };
  });
  const foundMessages = useGroup<FoundMessage>(online && query && plan.messages && !hint ? key : "", async (cursor) => {
    const page = await searchMessagesPage(transport, company, query, people, cursor);
    return {
      items: page.results.map((hit) => ({ ...hit, room: page.rooms.find(({ id }) => id === hit.conversationId) })),
      next: page.nextCursor,
      restarted: page.restarted,
    };
  });

  const limits = opened.query === query ? opened.limits : {};
  function part<T>(kind: SearchKind, { next, ...group }: Group<T>): SearchPart<T> {
    const limit = limits[kind] ?? FEW_ROWS;
    const open = limit > FEW_ROWS;
    const hidden = group.items.length > limit || group.hasNext;
    const show = (rows: number) => setOpened({ query, limits: { ...limits, [kind]: rows } });
    return {
      ...group,
      rows: group.items.slice(0, limit),
      ...(!open && hidden ? { seeAll: () => show(MORE_ROWS) } : {}),
      ...(open ? { seeLess: () => show(FEW_ROWS) } : {}),
      ...(open && hidden
        ? {
            showMore: () => {
              show(limit + MORE_ROWS);
              if (group.items.length < limit + MORE_ROWS) next();
            },
          }
        : {}),
    };
  }
  const onPhone = <T,>(items: readonly T[]): Group<T> => ({ ...OFF, state: query ? "ready" : "off", items });

  const groups = {
    tasks: part("tasks", onPhone(searchTasks(tasks, query))),
    people: part("people", foundPeople),
    projects: part("projects", onPhone(searchProjects(projects, query))),
    chats: part("chats", foundChats),
    messages: part<FoundMessage>("messages", online && query && hint ? { ...OFF, state: "failed", hint } : foundMessages),
  };
  const all = Object.values(groups);
  return {
    text,
    setText: (value: string) => setText(clipSearch(value)),
    /** The words without the spaces around them. */
    query,
    /** "Use fewer words." */
    problem: plan.problem,
    groups,
    loading: all.some(({ state }) => state === "loading"),
    failed: all.some(({ state }) => state === "failed"),
    found: all.reduce((sum, { items }) => sum + items.length, 0),
    /** The server has more than `found`. */
    foundMore: all.some(({ hasNext }) => hasNext),
  };
}
