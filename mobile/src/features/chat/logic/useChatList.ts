// M7-T02.4: the list of chats: spaces and sections in the shared order, unread numbers, the last message of
// each chat, and the filters. An unread number that is not known is undefined, never zero.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageAutomation } from "../../../../../shared/communication/attribution";
import { conversationDisplayName } from "../../../../../shared/communication/identity";
import { applyAttention, includeInUnreadFilter, loadAttention } from "../../../../../shared/communication/pagination";
import type { RealtimeSync } from "../../../../../shared/communication/realtime";
import { syncChanges } from "../../../../../shared/communication/receipts";
import {
  buildConnectNav,
  flattenNav,
  withFavoriteRooms,
  type NavRoom,
  type NavSection,
} from "../../../../../shared/communication/spaces";
import { client } from "../../../client";
import { useConnectNav } from "../../../navStore";
import { acquireRealtime } from "../../../realtime";
import type { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation } from "../../shell/workspaceTypes";

export const CHAT_FILTERS = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  { value: "chats", label: "Chats" },
  { value: "channels", label: "Channels" },
] as const;
export type ChatFilter = (typeof CHAT_FILTERS)[number]["value"];

/** The numbers are asked again after this time, also without a live connection. */
export const ATTENTION_POLL_MS = 15000;

export type ListedChat = Conversation & NavRoom;
export type ChatSummary = {
  conversationId: string;
  unread: number;
  latestText?: string;
  latestSenderId?: string;
  /** When the latest message was sent. Left out in an empty chat and by an older server. */
  latestAt?: string;
  /** T050: the latest message was posted by a workflow. */
  latestAutomation?: MessageAutomation;
};
/** What the list needs from the app data. The old and the new page give it as an argument. */
export type ChatListWorkspace = Pick<
  ReturnType<typeof useWorkspace>,
  "company" | "session" | "work" | "foreground" | "conversations" | "refresh" | "setError"
>;

/** Give the page a key of company, person, foreground and policy, so that nothing of the old one stays. */
export function useChatList(w: ChatListWorkspace) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ChatFilter>("all");
  const [summaries, setSummaries] = useState<Record<string, ChatSummary>>({});
  // Until the first summary request answers, a missing count is "loading",
  // not "unavailable", and is not announced (T009 minor).
  const [attempted, setAttempted] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  const refreshSummaries = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const { company, foreground, setError } = w;
  const chats = w.conversations as ListedChat[];
  const navState = useConnectNav(company, w.session?.user.id ?? "", foreground, chats);
  const { nav, reload: reloadNav } = navState;
  // Returning to the list (for example after changing a favorite in a
  // room's details) re-reads the navigation snapshot; the first focus is
  // the hook's own initial load.
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return;
      }
      void reloadNav().catch(() => {});
    }, [reloadNav]),
  );
  // Favorites past the loaded list pages come from the snapshot (and get
  // their unread counts like every listed room).
  const listed = withFavoriteRooms(chats, nav);
  const conversationIds = listed.map((c) => c.id).join(",");
  useFocusEffect(
    useCallback(() => {
      if (!company || !foreground || !conversationIds) return;
      let disposed = false;
      let loading = false;
      let again = false;
      const ids = conversationIds.split(",");
      async function checkAttention() {
        if (disposed) return;
        // A sync frame during a load asks again once the load ends, so a
        // read on another device is never lost to an in-flight older answer.
        if (loading) {
          again = true;
          return;
        }
        loading = true;
        try {
          const result = await loadAttention(
            ids,
            (query) =>
              client.request<{ conversations: ChatSummary[] }>(
                `/companies/${company}/communication/attention?conversationIds=${query}`,
              ),
            () => disposed,
          );
          if (disposed) return;
          // Rooms in unanswered batches become unknown (not zero); their old
          // previews are dropped rather than kept past a failed read.
          setSummaries(applyAttention(ids, result));
          setAttempted(true);
          if (result.error) setError((result.error as Error).message);
        } finally {
          loading = false;
          if (again && !disposed) {
            again = false;
            void checkAttention();
          }
        }
      }
      refreshSummaries.current = checkAttention;
      void checkAttention();
      const timer = setInterval(() => void checkAttention(), ATTENTION_POLL_MS);
      // T017.04: a read on another device of this user (phone or web) moves
      // the read revision; refetch the counts at once instead of waiting
      // for the poll. A shared socket may already have seen frames (it
      // lingers after release), so the baseline is its last frame. Without
      // one, the first frame refetches: it may be the first read ever.
      const lease = acquireRealtime(company);
      let last: RealtimeSync | null = lease?.connection.sync ?? null;
      const stopSync = lease?.connection.onSync((sync) => {
        const changed = syncChanges(last, sync);
        last = sync;
        if (changed.read) void checkAttention();
      });
      return () => {
        disposed = true;
        refreshSummaries.current = null;
        clearInterval(timer);
        stopSync?.();
        lease?.release();
      };
    }, [company, foreground, conversationIds, setError]),
  );
  // Pull-to-refresh reuses the workspace reload, which re-reads the current
  // company's conversation pages and drops results after a company/session
  // change. The page is keyed by company, so a stale completion never lands.
  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await w.refresh();
      if (alive.current) await refreshSummaries.current?.();
    } catch (e) {
      if (alive.current) w.setError((e as Error).message);
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }

  const query = search.trim().toLowerCase();
  const unread = (id: string): number | undefined => summaries[id]?.unread;
  const people = w.work?.people ?? [];
  const rows = listed.filter(
    (c) =>
      conversationDisplayName(c, people).toLowerCase().includes(query) &&
      (filter === "all" ||
        (filter === "unread" && includeInUnreadFilter(unread(c.id))) ||
        (filter === "channels" && c.kind === "channel") ||
        (filter === "chats" && c.kind !== "channel")),
  );
  // While filtering, every section is expanded and empty ones are hidden,
  // so a match is never inside a collapsed section.
  const filtering = !!query || filter !== "all";
  return {
    /** The spaces, categories and favorites of this person. */
    nav,
    reloadNav: () => reloadNav().catch(() => {}),
    search,
    setSearch,
    /** The typed words in small letters, without the spaces around them. */
    query,
    filter,
    setFilter,
    filtering,
    clearFilters: () => {
      setSearch("");
      setFilter("all");
    },
    /** Sections and chats in the order of the list. */
    items: flattenNav(buildConnectNav(rows, nav, { expandAll: filtering, hideEmpty: filtering })),
    /** How many chats fit the filter, also those inside a closed section. */
    found: rows.length,
    summaries,
    /** undefined: the number is not known. Never show or say it as zero. */
    unread,
    /** How many chats have unread messages. */
    unreadCount: listed.filter((c) => (unread(c.id) ?? 0) > 0).length,
    /** The server was asked at least once. A missing number is then "unavailable". */
    attempted,
    refreshing,
    refresh,
    toggleSection: (section: NavSection) => {
      void navState
        .toggleSection(section.key, !section.collapsed)
        .catch((e) => alive.current && setError((e as Error).message));
    },
    /** A viewer reads and does not start chats. */
    canStart: !!w.work && w.work.me.role !== "viewer",
  };
}
