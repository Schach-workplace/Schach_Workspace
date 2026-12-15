import { connectStyle, conversationType } from "./ConnectPresentation";
import { conversationDisplayName as conversationName } from "../../shared/communication/identity";
import { useCallback, useEffect, useEffectEvent, useState, useRef } from "react";
import { FlatList, RefreshControl } from "react-native";
import { Text, TextInput, Box, Pressable } from "./GluestackUI";
import { router, useFocusEffect } from "expo-router";
import { client } from "./client";
import { acquireRealtime } from "./realtime";
import { syncChanges } from "../../shared/communication/receipts";
import type { RealtimeSync } from "../../shared/communication/realtime";
import { Page, useWorkspace } from "./Workspace";
import { Action, PersonAvatar, Sheet, ui } from "./ConnectUI";
import { copy as copyStyle } from "./copy";
import { colors } from "./mobileTheme";
import { FilterBar, ScreenHeading } from "./MobileUI";
import {
  applyAttention,
  includeInUnreadFilter,
  loadAttention,
} from "../../shared/communication/pagination";

const conversationFilters = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  { value: "chats", label: "Chats" },
  { value: "channels", label: "Channels" },
] as const;

type ConversationSummary = {
  conversationId: string;
  unread: number;
  latestText?: string;
  latestSenderId?: string;
};

export { conversationName };
export default function ConnectList() {
  const w = useWorkspace();
  return (
    <List
      key={
        w.company +
        ":" +
        w.session?.user.id +
        ":" +
        w.foreground +
        ":" +
        w.policyEpoch
      }
    />
  );
}
function List() {
  const w = useWorkspace();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<(typeof conversationFilters)[number]["value"]>("all");
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState(false);
  const [summaries, setSummaries] = useState<Record<string, ConversationSummary>>({});
  // Until the first summary request answers, a missing count is "loading",
  // not "unavailable", and is not announced (T009 minor).
  const [attempted, setAttempted] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const canStartConversation = !!w.work && w.work.me.role !== "viewer";
  const alive = useRef(true);
  const refreshSummaries = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const { company, foreground, setError } = w;
  const conversationIds = w.conversations.map((c) => c.id).join(",");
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
              client.request<{ conversations: ConversationSummary[] }>(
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
      const timer = setInterval(() => void checkAttention(), 15000);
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
  // change. This list is keyed by company, so a stale completion never lands.
  async function pullToRefresh() {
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
  function open(id: string, messageId?: string) {
    w.select(id);
    router.push({
      pathname: "/chat/[id]",
      params: { id, company: w.company, messageId },
    });
  }
  const query = q.trim().toLowerCase();
  // Undefined means the count has not loaded: never shown or announced as zero.
  const unread = (id: string): number | undefined => summaries[id]?.unread;
  const unreadCount = w.conversations.filter((c) => (unread(c.id) ?? 0) > 0).length;
  const rows = w.conversations.filter(
    (c) =>
      conversationName(c, w.work?.people ?? [])
        .toLowerCase()
        .includes(query) &&
      (filter === "all" ||
        (filter === "unread" && includeInUnreadFilter(unread(c.id))) ||
        (filter === "channels" && c.kind === "channel") ||
        (filter === "chats" && c.kind !== "channel")),
  );
  return (
    <Page scroll={false}>
      <FlatList
        ListHeaderComponent={
          <Box style={connectStyle.directoryHeader}>
            <ScreenHeading
              title="Connect"
              action={canStartConversation && (
                <Action primary title="New conversation" onPress={() => setCreating(true)} />
              )}
            />
            <Box style={connectStyle.field}>
              <Text style={connectStyle.sectionTitle}>Filter conversations</Text>
              <TextInput
                placeholderTextColor={colors.secondary}
                style={[ui.input, connectStyle.search]}
                testID="connect-conversation-filter"
                accessibilityLabel="Filter conversations"
                placeholder="Search by name"
                value={q}
                onChangeText={setQ}
              />
            </Box>
            <FilterBar
              tabs
              label="Conversation filter"
              options={conversationFilters}
              value={filter}
              onChange={setFilter}
            />
            <Box style={connectStyle.summary}>
              <Box style={connectStyle.field}>
                <Text accessibilityRole="header" style={connectStyle.sectionTitle}>
                  {filter === "unread"
                    ? "Unread conversations"
                    : query
                      ? "Search results"
                      : "Conversations"}{" "}
                  · {rows.length}
                </Text>
                {unreadCount > 0 && filter !== "unread" && (
                  <Text style={connectStyle.support}>
                    {unreadCount} with unread messages
                  </Text>
                )}
              </Box>
              <Action
                title="Search & saved messages"
                quiet
                onPress={() => setSearch(true)}
              />
            </Box>
          </Box>
        }
        data={rows}
        keyExtractor={(c) => c.id}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} />
        }
        renderItem={({ item: c }) => {
          const summary = summaries[c.id];
          const known = unread(c.id);
          const count = known ?? 0;
          const name = conversationName(c, w.work?.people ?? []);
          const text = summary?.latestText?.trim().replace(/\s+/g, " ");
          const latest =
            !c.archived && summary?.latestSenderId
              ? `${summary.latestSenderId === w.session?.user.id ? "You: " : ""}${text || "Attachment"}`
              : "";
          const subtitle = latest || conversationType(c);
          return (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              accessibilityLabel={
                name +
                (known === undefined
                  ? attempted
                    ? ", unread count unavailable"
                    : ""
                  : count > 0
                    ? `, ${count} unread ${count === 1 ? "message" : "messages"}`
                    : "") +
                `, ${subtitle}`
              }
              onPress={() => open(c.id)}
              style={({ pressed }) => [
                ui.conversation,
                connectStyle.conversation,
                count > 0 && connectStyle.unread,
                pressed && connectStyle.pressed,
              ]}
            >
              <PersonAvatar name={c.kind === "channel" ? "#" : name} />
              <Box style={connectStyle.conversationText}>
                <Text style={ui.name}>{name}</Text>
                <Text style={ui.subtitle} numberOfLines={2}>
                  {subtitle}
                </Text>
              </Box>
              {count > 0 && <Text style={ui.badge}>{count}</Text>}
            </Pressable>
          );
        }}
        ListFooterComponent={
          <Box style={copyStyle.stack}>
            {!rows.length && (
              <Box style={ui.empty}>
                <Text accessibilityRole="header" style={ui.title}>
                  {query || filter !== "all" || !canStartConversation
                    ? "No matching conversations"
                    : "Start a conversation"}
                </Text>
                <Text style={ui.subtitle}>
                  {query || filter !== "all"
                    ? "Try another name or show all conversations."
                    : canStartConversation
                      ? "Message a person or bring your team together."
                      : "Conversations available to you appear here."}
                </Text>
                {!!(query || filter !== "all") && (
                  <Action
                    title="Clear filters"
                    onPress={() => {
                      setQ("");
                      setFilter("all");
                    }}
                  />
                )}
                {canStartConversation && !query && filter === "all" && (
                  <Action
                    primary
                    title="Message a person"
                    onPress={() => setCreating(true)}
                  />
                )}
              </Box>
            )}
            {w.listMore && (
              <Action
                title="Load more conversations"
                onPress={w.loadMoreConversations}
              />
            )}
            <Box style={connectStyle.navigation}>
              {w.work && w.work.me.role !== "member" && (
                <Action
                  title="Overview"
                  onPress={() =>
                    router.push({
                      pathname: "/overview",
                      params: { company: w.company },
                    })
                  }
                />
              )}
              {w.work && (
                <Action
                  title="Workload"
                  onPress={() =>
                    router.push({
                      pathname: "/workload",
                      params: { company: w.company },
                    })
                  }
                />
              )}
            </Box>
          </Box>
        }
      />
      {creating && (
        <NewChat
          onClose={() => setCreating(false)}
          onOpen={(id) => {
            setCreating(false);
            open(id);
          }}
        />
      )}
      {search && (
        <SearchSheet
          onClose={() => setSearch(false)}
          onOpen={(id, messageId) => {
            setSearch(false);
            open(id, messageId);
          }}
        />
      )}
    </Page>
  );
}
function NewChat({
  onClose,
  onOpen,
}: {
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const w = useWorkspace();
  const [kind, setKind] = useState("dm");
  const [title, setTitle] = useState("");
  const [q, setQ] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [publicChannel, setPublic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  const creating = useRef(false);
  const query = q.trim().toLowerCase();
  const people = (w.work?.people ?? []).filter(
    (person) =>
      person.active &&
      person.id !== w.session?.user.id &&
      person.name.toLowerCase().includes(query),
  );
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function create(participantIds = ids) {
    if (creating.current) return;
    creating.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await client.request<{ id: string }>(
        `/companies/${w.company}/conversations`,
        "POST",
        {
          kind,
          ...(kind !== "dm" ? { title: title.trim() } : {}),
          public: kind === "channel" && publicChannel,
          participantIds,
        },
      );
      if (!alive.current) return;
      await w.refresh();
      if (alive.current) onOpen(result.id);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      creating.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <Sheet
      busy={busy}
      title="New conversation"
      onClose={onClose}
      footer={kind === "dm" ? undefined : (
        <Action
          primary
          busy={busy}
          title="Create conversation"
          disabled={
            !title.trim() ||
            (!(kind === "channel" && publicChannel) && !ids.length)
          }
          onPress={() => void create()}
        />
      )}
    >
      <Box style={ui.row}>
        {[
          ["dm", "Direct message"],
          ["group", "Group"],
          ["channel", "Channel"],
        ].map(([value, label]) => (
          <Action
            key={value}
            title={label}
            disabled={busy}
            selected={kind === value}
            onPress={() => {
              setKind(value);
              setIds([]);
            }}
          />
        ))}
      </Box>
      {kind === "dm" ? (
        <Text style={ui.subtitle}>
          Choose someone to open a private conversation.
        </Text>
      ) : (
        <Box style={connectStyle.field}>
          <Text style={connectStyle.sectionTitle}>Conversation name</Text>
          <TextInput
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Conversation name"
            placeholder="Name your conversation"
            maxLength={120}
            style={[ui.input, connectStyle.search]}
            editable={!busy}
            value={title}
            onChangeText={setTitle}
          />
        </Box>
      )}
      {kind === "channel" && (
        <Action
          title={publicChannel ? "Company channel ✓" : "Private channel"}
          selected={publicChannel}
          disabled={busy}
          onPress={() => setPublic((v) => !v)}
        />
      )}
      {kind === "channel" && publicChannel && (
        <Text style={ui.subtitle}>
          Every active company member can read retained history.
        </Text>
      )}
      <Box style={connectStyle.field}>
        <Text style={connectStyle.sectionTitle}>Find a person</Text>
        <TextInput
          placeholderTextColor={colors.secondary}
          accessibilityLabel="Find a person"
          placeholder="Search by name"
          style={[ui.input, connectStyle.search]}
          value={q}
          editable={!busy}
          onChangeText={setQ}
        />
      </Box>
      {kind !== "dm" && (
        <Text style={ui.subtitle} accessibilityLiveRegion="polite">
          {ids.length} selected
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={ui.error}>
          {error}
        </Text>
      )}
      {busy && kind === "dm" && (
        <Text style={ui.subtitle} accessibilityLiveRegion="polite">
          Opening conversation…
        </Text>
      )}
      {people.length === 0 && (
        <Text style={ui.subtitle}>
          {query ? "No people match your search." : "No people are available to add."}
        </Text>
      )}
      {people.map((p) => (
          <Pressable
            key={p.id}
            accessibilityRole="button"
            accessibilityLabel={p.name}
            accessibilityState={{ selected: ids.includes(p.id), disabled: busy }}
            disabled={busy}
            style={({ pressed }) => [
              ui.conversation,
              connectStyle.conversation,
              ids.includes(p.id) && ui.selected,
              pressed && connectStyle.pressed,
            ]}
            onPress={() =>
              kind === "dm"
                ? void create([p.id])
                : setIds((old) =>
                    old.includes(p.id)
                      ? old.filter((id) => id !== p.id)
                      : [...old, p.id],
                  )
            }
          >
            <PersonAvatar name={p.name} />
            <Box style={connectStyle.conversationText}>
              <Text style={ui.name}>{p.name}</Text>
              <Text style={ui.subtitle}>
                {kind === "dm"
                  ? "Open direct message"
                  : ids.includes(p.id)
                    ? "Selected"
                    : "Add to conversation"}
              </Text>
            </Box>
          </Pressable>
      ))}
    </Sheet>
  );
}
export function SearchSheet({
  onClose,
  onOpen,
  conversation = "",
}: {
  onClose: () => void;
  onOpen: (id: string, messageId?: string) => void;
  conversation?: string;
}) {
  const w = useWorkspace();
  const [q, setQ] = useState("");
  const [path, setPath] = useState("");
  const [rows, setRows] = useState<
    { id: string; body: string; conversationId: string }[]
  >([]);
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(false);
  const sequence = useRef(0);
  async function find(value: string, background = false) {
    const request = ++sequence.current;
    const generation = client.generation;
    const current = () =>
      request === sequence.current && generation === client.generation;
    if (!background) {
      setPath(value);
      setRows([]);
      setError("");
      setSearching(true);
    }
    try {
      const v = await client.request<{ messages: typeof rows }>(value);
      if (!current()) return;
      setRows(v.messages);
      setError("");
    } catch (e) {
      if (!current()) return;
      setRows([]);
      setError((e as Error).message);
    } finally {
      if (request === sequence.current) setSearching(false);
    }
  }
  const recheck = useEffectEvent(() => {
    if (path && !searching) void find(path, true);
  });
  useEffect(() => {
    if (!path) return;
    const timer = setInterval(() => recheck(), 15000);
    return () => clearInterval(timer);
  }, [path]);
  function searchMessages() {
    const query = q.trim();
    if (!query || searching) return;
    void find(
      `/companies/${w.company}/communication/search?q=${encodeURIComponent(query)}`,
    );
  }
  const resultHeading = path.endsWith("/saved")
    ? "Saved messages"
    : path.endsWith("/pins") ? "Pinned messages" : "Search results";
  return (
    <Sheet title="Find messages" onClose={onClose}>
      <Box style={connectStyle.field}>
        <Text style={connectStyle.sectionTitle}>Search company messages</Text>
        <TextInput
          placeholderTextColor={colors.secondary}
          style={[ui.input, connectStyle.search]}
          placeholder="Enter a word or phrase"
          accessibilityLabel="Search authorized messages"
          returnKeyType="search"
          maxLength={200}
          value={q}
          onChangeText={setQ}
          onSubmitEditing={searchMessages}
        />
      </Box>
      <Box style={ui.row}>
        <Action
          title="Search"
          primary
          disabled={!q.trim() || searching}
          onPress={searchMessages}
        />
        <Action
          title="Saved & reminders"
          disabled={searching}
          onPress={() =>
            void find(`/companies/${w.company}/communication/saved`)
          }
        />
        {!!conversation && (
          <Action
            title="Pins"
            disabled={searching}
            onPress={() =>
              void find(
                `/companies/${w.company}/conversations/${conversation}/pins`,
              )
            }
          />
        )}
      </Box>
      {!!path && !searching && !error && (
        <Box style={connectStyle.field}>
          <Text
            accessibilityRole="header"
            accessibilityLabel={`${resultHeading}: ${rows.length} ${rows.length === 1 ? "message" : "messages"}`}
            style={connectStyle.sectionTitle}
          >
            {resultHeading} · {rows.length}
          </Text>
          <Text style={ui.subtitle}>
            {path.endsWith("/saved") ? "Only you can see your saves and reminders."
              : path.endsWith("/pins") ? "People with access to this conversation can see its pins."
              : "Results are limited to messages you can access in this company."}
          </Text>
        </Box>
      )}
      {rows.map((m) => {
        const source = w.conversations.find((c) => c.id === m.conversationId);
        return (
          <Pressable
            key={m.id}
            style={({ pressed }) => [
              ui.conversation,
              connectStyle.conversation,
              pressed && connectStyle.pressed,
            ]}
            onPress={() => onOpen(m.conversationId, m.id)}
            accessibilityRole="button"
            accessibilityHint="Opens the original message."
          >
            <Box style={connectStyle.conversationText}>
              <Text style={connectStyle.sectionTitle}>
                {source ? conversationName(source, w.work?.people ?? []) : "Conversation"}
              </Text>
              <Text style={ui.body} numberOfLines={3}>{m.body || "Attachment"}</Text>
            </Box>
          </Pressable>
        );
      })}
      {searching && (
        <Text style={ui.subtitle} accessibilityLiveRegion="polite">
          Checking messages…
        </Text>
      )}
      {!!(path && !rows.length && !error && !searching) && (
        <Text style={ui.subtitle}>No accessible messages.</Text>
      )}
      {!!error && (
        <Box style={copyStyle.stack}>
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={ui.error}
          >
            {error}
          </Text>
          <Action title="Retry message search" onPress={() => void find(path)} />
        </Box>
      )}
    </Sheet>
  );
}
