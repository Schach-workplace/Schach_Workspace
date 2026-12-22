import { attributedAuthor, automatedLabel, type MessageAutomation } from "../../shared/communication/attribution";
import { connectStyle, conversationType } from "./ConnectPresentation";
import { conversationDisplayName as conversationName } from "../../shared/communication/identity";
import { useCallback, useEffect, useEffectEvent, useState, useRef } from "react";
import { FlatList, RefreshControl, type ViewStyle } from "react-native";
import { Text, TextInput, Box, Pressable } from "./GluestackUI";
import { router, useFocusEffect } from "expo-router";
import { client } from "./client";
import { searchDirectoryPage, searchMessagesPage, type SearchTransport } from "./searchClient";
import {
  highlightSegments,
  mergeSearchPage,
  parseSearchQuery,
  recentSearches,
  recentSearchKey,
  rememberSearch,
  searchSnippet,
  searchTerms,
  type MessageSearchHit,
  type SearchPerson,
  type SearchRoom,
} from "../../shared/communication/search";
import { EXTERNAL_CHANNEL_BADGE, externalAuthorName } from "../../shared/communication/externalChannels";
import { acquireRealtime } from "./realtime";
import { syncChanges } from "../../shared/communication/receipts";
import type { RealtimeSync } from "../../shared/communication/realtime";
import { Page, useWorkspace, type Conversation } from "./Workspace";
import { Action, PersonAvatar, Sheet, ui } from "./ConnectUI";
import { copy as copyStyle } from "./copy";
import { colors, metrics, space } from "./mobileTheme";
import { useConnectNav } from "./navStore";
import { CreateSpaceSheet, ManageSpaceSheet } from "./SpaceSheets";
import {
  buildConnectNav,
  CHANNEL_TYPE_HINTS,
  CHANNEL_TYPE_LABELS,
  channelTypeRequest,
  compareCategories,
  compareSpaces,
  flattenNav,
  roomSubtitle,
  withFavoriteRooms,
  type ChannelType,
  type NavRoom,
  type NavSection,
  type NavSnapshot,
} from "../../shared/communication/spaces";
import { parseTagText } from "../../shared/communication/threads";
import { FilterBar, ScreenHeading } from "./MobileUI";
import { RoomInvitationsInbox } from "./RoomMembership";
import {
  applyAttention,
  includeInUnreadFilter,
  loadAttention,
} from "../../shared/communication/pagination";
import { OfflineNotices } from "./QueuedMessages";
import { ScheduledOverviewSheet } from "./ScheduledList";
import { useConnectCapabilities } from "./messageFormat";

const conversationFilters = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
  { value: "chats", label: "Chats" },
  { value: "channels", label: "Channels" },
] as const;

// T019: rooms grouped by the shared navigation order (favorites, spaces and
// their categories, channels, groups, direct messages).
type NavConversation = Conversation & NavRoom;
const navStyle = {
  section: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingVertical: space.sm,
    minHeight: metrics.touch,
  } as ViewStyle,
  sectionRow: { minHeight: metrics.touch, minWidth: metrics.touch, flexDirection: "row", alignItems: "center", gap: space.sm } as ViewStyle,
  nested: { marginLeft: space.lg } as ViewStyle,
  nestedTwice: { marginLeft: space.lg * 2 } as ViewStyle,
};
const roomCount = (s: NavSection): number =>
  s.rooms.length + s.children.reduce((n, c) => n + roomCount(c), 0);

type ConversationSummary = {
  conversationId: string;
  unread: number;
  latestText?: string;
  latestSenderId?: string;
  /** T050: the latest message was posted by a workflow. */
  latestAutomation?: MessageAutomation;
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
  // T019: "New channel" from a space or category header preselects it.
  const [target, setTarget] = useState<{ spaceId?: string; categoryId?: string } | null>(null);
  const [search, setSearch] = useState(false);
  // T027: every room's scheduled messages (also rooms the user lost).
  const [scheduled, setScheduled] = useState(false);
  const capabilities = useConnectCapabilities(w.company, w.session?.user.id ?? "");
  // T019 review item 5: space administration on mobile.
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [managing, setManaging] = useState("");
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
  const navState = useConnectNav(
    company,
    w.session?.user.id ?? "",
    foreground,
    w.conversations as NavConversation[],
  );
  const reloadNav = navState.reload;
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
  const listed = withFavoriteRooms(w.conversations as NavConversation[], navState.nav);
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
  const unreadCount = listed.filter((c) => (unread(c.id) ?? 0) > 0).length;
  const rows = listed.filter(
    (c) =>
      conversationName(c, w.work?.people ?? [])
        .toLowerCase()
        .includes(query) &&
      (filter === "all" ||
        (filter === "unread" && includeInUnreadFilter(unread(c.id))) ||
        (filter === "channels" && c.kind === "channel") ||
        (filter === "chats" && c.kind !== "channel")),
  );
  // While filtering, every section is expanded and empty ones are hidden,
  // so a match is never inside a collapsed section.
  const filtering = !!query || filter !== "all";
  const items = flattenNav(
    buildConnectNav(rows, navState.nav, {
      expandAll: filtering,
      hideEmpty: filtering,
    }),
  );
  const managedSpace = managing ? navState.nav.spaces.find((s) => s.id === managing) : undefined;
  function toggleSection(section: NavSection) {
    void navState
      .toggleSection(section.key, !section.collapsed)
      .catch((e) => alive.current && setError((e as Error).message));
  }
  function renderSection(section: NavSection, depth: 0 | 1) {
    const count = roomCount(section);
    const expanded = filtering || !section.collapsed;
    return (
      <Box
        key={section.key}
        style={[navStyle.section, depth === 1 && navStyle.nested]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${section.title}, ${count} ${count === 1 ? "conversation" : "conversations"}`}
          accessibilityHint={
            filtering ? undefined : expanded ? "Hides this section." : "Shows this section."
          }
          accessibilityState={{ expanded, disabled: filtering }}
          disabled={filtering}
          onPress={() => toggleSection(section)}
          style={({ pressed }) => [
            navStyle.sectionRow,
            { flex: 1 },
            pressed && connectStyle.pressed,
          ]}
        >
          <Text style={connectStyle.sectionTitle}>
            {`${expanded ? "▾" : "▸"} ${section.icon ? section.icon + " " : ""}${section.title} · ${count}`}
          </Text>
        </Pressable>
        {section.kind === "space" &&
          navState.nav.spaces.find((s) => s.id === section.spaceId)?.canManage && (
            <Action
              quiet
              title="Manage"
              accessibilityLabel={`Manage space ${section.title}`}
              onPress={() => setManaging(section.spaceId ?? "")}
            />
          )}
        {canStartConversation &&
          section.canCreateChannel &&
          (section.kind === "space" || section.kind === "category") && (
            <Action
              quiet
              title="New channel"
              accessibilityLabel={`New channel in ${section.title}`}
              onPress={() => {
                setTarget({ spaceId: section.spaceId, categoryId: section.categoryId });
                setCreating(true);
              }}
            />
          )}
      </Box>
    );
  }
  return (
    <Page scroll={false}>
      <FlatList
        ListHeaderComponent={
          <Box style={connectStyle.directoryHeader}>
            <ScreenHeading
              title="Chat"
              action={canStartConversation && (
                <Action primary title="New conversation" onPress={() => setCreating(true)} />
              )}
            />
            <OfflineNotices />
            {w.company && w.session?.user.id && (
              <RoomInvitationsInbox
                company={w.company}
                user={w.session.user.id}
                onJoined={(id) => {
                  void w.refresh().catch(() => {});
                  open(id);
                }}
                onError={w.setError}
              />
            )}
            <Box style={connectStyle.field}>
              <Text style={connectStyle.sectionTitle}>Filter conversations</Text>
              <TextInput
                placeholderTextColor={colors.secondary}
                style={[ui.input, connectStyle.search]}
                testID="connect-conversation-filter"
                accessibilityLabel="Filter conversations"
                placeholder="Name or channel"
                returnKeyType="search"
                autoCorrect={false}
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
                <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={connectStyle.sectionTitle}>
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
              {capabilities?.scheduledSend && (
                <Action title="Scheduled messages" quiet onPress={() => setScheduled(true)} />
              )}
              {navState.nav.canCreateSpace && (
                <Action title="New space" quiet onPress={() => setCreatingSpace(true)} />
              )}
            </Box>
          </Box>
        }
        data={items}
        keyExtractor={(item) => item.key}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} />
        }
        renderItem={({ item }) => {
          if (item.type === "section") return renderSection(item.section, item.depth);
          const c = item.room;
          const summary = summaries[c.id];
          const known = unread(c.id);
          const count = known ?? 0;
          const name = conversationName(c, w.work?.people ?? []);
          const text = summary?.latestText?.trim().replace(/\s+/g, " ");
          const latest =
            !c.archived && summary?.latestSenderId
              ? `${summary.latestAutomation ? "Automated: " : summary.latestSenderId === w.session?.user.id ? "You: " : ""}${text || "Attachment"}`
              : "";
          const subtitle =
            (c.externalShared ? `${EXTERNAL_CHANNEL_BADGE} · ` : "") +
            (latest || (c.kind === "channel" ? roomSubtitle(c) : conversationType(c)));
          return (
            <Pressable
              key={item.key}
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
                item.depth === 1 && navStyle.nested,
                item.depth === 2 && navStyle.nestedTwice,
              ]}
            >
              <PersonAvatar name={c.kind === "channel" ? c.icon || "#" : name} />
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
          nav={navState.nav}
          initial={target}
          onClose={() => {
            setCreating(false);
            setTarget(null);
          }}
          onOpen={(id) => {
            setCreating(false);
            setTarget(null);
            void reloadNav().catch(() => {});
            open(id);
          }}
        />
      )}
      {creatingSpace && (
        <CreateSpaceSheet
          onClose={() => setCreatingSpace(false)}
          onCreated={() => {
            setCreatingSpace(false);
            void reloadNav().catch(() => {});
          }}
        />
      )}
      {managedSpace && (
        <ManageSpaceSheet
          space={managedSpace}
          nav={navState.nav}
          onChanged={() => reloadNav().catch(() => {})}
          onClose={() => setManaging("")}
        />
      )}
      {scheduled && w.session?.user.id && (
        <ScheduledOverviewSheet
          company={w.company}
          userId={w.session.user.id}
          rooms={w.conversations}
          label={(room) => conversationName(room, w.work?.people ?? [])}
          onClose={() => setScheduled(false)}
          onOpen={(id) => {
            setScheduled(false);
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
  nav,
  initial,
  onClose,
  onOpen,
}: {
  nav: NavSnapshot;
  initial: { spaceId?: string; categoryId?: string } | null;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const w = useWorkspace();
  const [kind, setKind] = useState(initial ? "channel" : "dm");
  const [title, setTitle] = useState("");
  const [q, setQ] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  // T019: standard (company-visible), private or announcement channel,
  // optional topic, and placement in a space and category. The server
  // decides whether this user may create a channel there.
  const [channelKind, setChannelKind] = useState<ChannelType>("private");
  const [topic, setTopic] = useState("");
  // T022.03: a forum channel lists its top-level messages as topics.
  const [forum, setForum] = useState(false);
  const [tagText, setTagText] = useState("");
  const [spaceId, setSpaceId] = useState(initial?.spaceId ?? "");
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const spaces = nav.spaces
    .filter((s) => !s.archived && (s.canCreateChannel || s.id === initial?.spaceId))
    .sort(compareSpaces);
  const categories = nav.categories
    .filter((c) => c.spaceId === spaceId)
    .sort(compareCategories);
  const publicChannel = kind === "channel" && channelTypeRequest(channelKind).public;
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
    const tags = parseTagText(tagText);
    if (kind === "channel" && forum && tags.error) {
      setError(tags.error);
      return;
    }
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
          ...(kind === "channel" && channelKind === "announcement"
            ? { postingPolicy: "announcement" }
            : {}),
          ...(kind === "channel" && spaceId ? { spaceId } : {}),
          ...(kind === "channel" && spaceId && categoryId ? { categoryId } : {}),
          ...(kind === "channel" && topic.trim() ? { topic: topic.trim() } : {}),
          ...(kind === "channel" && forum ? { layout: "forum", forumTags: tags.tags } : {}),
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
          title={
            kind === "channel"
              ? `Create ${CHANNEL_TYPE_LABELS[channelKind].toLowerCase()}`
              : "Create conversation"
          }
          disabled={
            !title.trim() ||
            (!publicChannel && !ids.length)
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
        <Box style={connectStyle.field}>
          <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Channel type</Text>
          <Box style={ui.row}>
            {(["standard", "private", "announcement"] as const).map((type) => (
              <Action
                key={type}
                title={CHANNEL_TYPE_LABELS[type]}
                selected={channelKind === type}
                disabled={busy}
                onPress={() => setChannelKind(type)}
              />
            ))}
          </Box>
          <Text style={ui.subtitle}>{CHANNEL_TYPE_HINTS[channelKind]}</Text>
          {publicChannel && (
            <Text style={ui.subtitle}>
              Every active company member can read retained history.
            </Text>
          )}
          <Action
            title="Forum: each new message starts a topic"
            accessibilityLabel="Forum: each new message starts a topic with replies, tags and a resolved status"
            selected={forum}
            disabled={busy}
            onPress={() => setForum(!forum)}
          />
          {forum && (
            <TextInput
              placeholderTextColor={colors.secondary}
              accessibilityLabel="Topic tags (optional, comma-separated)"
              placeholder="Topic tags, e.g. question, bug, idea"
              maxLength={600}
              style={[ui.input, connectStyle.search]}
              editable={!busy}
              value={tagText}
              onChangeText={setTagText}
            />
          )}
          <Text style={connectStyle.sectionTitle}>Topic (optional)</Text>
          <TextInput
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Channel topic"
            placeholder="What this channel is for"
            maxLength={250}
            style={[ui.input, connectStyle.search]}
            editable={!busy}
            value={topic}
            onChangeText={setTopic}
          />
          {spaces.length > 0 && (
            <>
              <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Space</Text>
              <Box style={ui.row}>
                <Action
                  title="No space"
                  selected={!spaceId}
                  disabled={busy}
                  onPress={() => {
                    setSpaceId("");
                    setCategoryId("");
                  }}
                />
                {spaces.map((s) => (
                  <Action
                    key={s.id}
                    title={s.name}
                    selected={spaceId === s.id}
                    disabled={busy}
                    onPress={() => {
                      setSpaceId(s.id);
                      setCategoryId("");
                    }}
                  />
                ))}
              </Box>
            </>
          )}
          {!!spaceId && categories.length > 0 && (
            <>
              <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Category</Text>
              <Box style={ui.row}>
                <Action
                  title="Uncategorized"
                  selected={!categoryId}
                  disabled={busy}
                  onPress={() => setCategoryId("")}
                />
                {categories.map((c) => (
                  <Action
                    key={c.id}
                    title={c.name}
                    selected={categoryId === c.id}
                    disabled={busy}
                    onPress={() => setCategoryId(c.id)}
                  />
                ))}
              </Box>
            </>
          )}
        </Box>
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
  const people = w.work?.people ?? [];
  const [q, setQ] = useState("");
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
  const transport: SearchTransport = {
    search: <T,>(path: string) => client.requestSearch<T>(path),
    request: <T,>(path: string) => client.request<T>(path),
  };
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
  function searchFor(kind: SearchMode, text: string, cursor = "", background = false) {
    const value = text.trim();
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
    const timer = setInterval(() => recheck(), 15000);
    return () => clearInterval(timer);
  }, [view]);
  function submit(text = q) {
    if (!text.trim() || searching) return;
    searchFor(mode, text);
  }
  const count =
    view === "messages" ? hits.length
      : view === "rooms" ? rooms.length
      : view === "people" ? found.length
      : rows.length;
  const noun =
    view === "rooms" ? (count === 1 ? "room" : "rooms")
      : view === "people" ? (count === 1 ? "person" : "people")
      : count === 1 ? "message" : "messages";
  const resultHeading =
    view === "saved" ? "Saved messages"
      : view === "pins" ? "Pinned messages"
      : view === "rooms" ? "Rooms"
      : view === "people" ? "People"
      : "Search results";
  const roomName = (id: string) => {
    const source = w.conversations.find((c) => c.id === id);
    return source ? conversationName(source, people) : "Conversation";
  };
  const rowStyle = ({ pressed }: { pressed: boolean }) => [
    ui.conversation,
    connectStyle.conversation,
    pressed && connectStyle.pressed,
  ];
  const marked = (text: string, words: readonly string[]) =>
    highlightSegments(text, words).map((s, i) =>
      s.match ? (
        <Text key={i} style={searchMark}>
          {s.text}
        </Text>
      ) : (
        s.text
      ),
    );
  return (
    <Sheet title="Find messages" onClose={onClose}>
      <Box style={ui.row} accessibilityRole="tablist">
        {(["messages", "rooms", "people"] as const).map((kind) => (
          <Action
            key={kind}
            title={kind === "messages" ? "Messages" : kind === "rooms" ? "Rooms" : "People"}
            primary={mode === kind}
            disabled={searching}
            onPress={() => setMode(kind)}
          />
        ))}
      </Box>
      <Box style={connectStyle.field}>
        <Text style={connectStyle.sectionTitle}>
          {mode === "messages" ? "Search company messages" : mode === "rooms" ? "Find rooms" : "Find people"}
        </Text>
        <TextInput
          placeholderTextColor={colors.secondary}
          style={[ui.input, connectStyle.search]}
          placeholder={
            mode === "messages"
              ? "Words, from:@name, in:#room, has:file, on:2026-01-31"
              : "Enter a name"
          }
          accessibilityLabel={
            mode === "messages" ? "Search authorized messages" : mode === "rooms" ? "Search rooms" : "Search people"
          }
          accessibilityHint={
            mode === "messages"
              ? "Filters: from:@name, in:#room, has:file, on:, after: or before: a date as YYYY-MM-DD."
              : undefined
          }
          returnKeyType="search"
          maxLength={200}
          value={q}
          onChangeText={setQ}
          onSubmitEditing={() => submit()}
        />
      </Box>
      <Box style={ui.row}>
        <Action
          title="Search"
          primary
          disabled={!q.trim() || searching}
          onPress={() => submit()}
        />
        {mode === "messages" && !!conversation && (
          <Action
            title={onlyHere ? "This conversation only ✓" : "This conversation only"}
            disabled={searching}
            onPress={() => setOnlyHere((v) => !v)}
          />
        )}
        <Action
          title="Saved & reminders"
          disabled={searching}
          onPress={() => openList("saved")}
        />
        {!!conversation && (
          <Action
            title="Pins"
            disabled={searching}
            onPress={() => openList("pins")}
          />
        )}
      </Box>
      {!view && recent.length > 0 && (
        <Box style={connectStyle.field}>
          <Text accessibilityRole="header" style={connectStyle.sectionTitle}>
            Recent searches
          </Text>
          <Box style={ui.row}>
            {recent.map((text) => (
              <Action
                key={text}
                title={text}
                onPress={() => {
                  setQ(text);
                  submit(text);
                }}
              />
            ))}
          </Box>
        </Box>
      )}
      {!!view && !searching && !error && (
        <Box style={connectStyle.field}>
          <Text
            accessibilityRole="header"
            accessibilityLabel={`${resultHeading}: ${count}${next ? " or more" : ""} ${noun}`}
            style={connectStyle.sectionTitle}
          >
            {resultHeading} · {count}
            {next ? "+" : ""}
          </Text>
          <Text style={ui.subtitle}>
            {view === "saved" ? "Only you can see your saves and reminders."
              : view === "pins" ? "People with access to this conversation can see its pins."
              : view === "rooms" ? "Public channels and rooms you belong to."
              : view === "people" ? "Active people in this company."
              : "Results are limited to messages you can access in this company."}
          </Text>
          {!!note && (
            <Text style={ui.subtitle} accessibilityLiveRegion="polite">
              {note}
            </Text>
          )}
        </Box>
      )}
      {(view === "saved" || view === "pins") &&
        rows.map((m) => (
          <Pressable
            key={m.id}
            style={rowStyle}
            onPress={() => onOpen(m.conversationId, m.id)}
            accessibilityRole="button"
            accessibilityHint="Opens the original message."
          >
            <Box style={connectStyle.conversationText}>
              <Text style={connectStyle.sectionTitle}>{roomName(m.conversationId)}</Text>
              {!!m.automation && <Text style={ui.subtitle}>{automatedLabel(m.automation)}</Text>}
              <Text style={ui.body} numberOfLines={3}>{m.body || "Attachment"}</Text>
            </Box>
          </Pressable>
        ))}
      {view === "messages" &&
        hits.map((m) => {
          // Plain-text snippet (never markup) with matching words marked.
          const snippet = searchSnippet(m.body, m.format, terms);
          const plain = snippet.segments.map((s) => s.text).join("");
          const person = people.find((p) => p.id === m.senderId)?.name;
          const sender = m.external
            ? externalAuthorName(m.external)
            : person
              ? attributedAuthor(person, m.automation)
              : automatedLabel(m.automation);
          const where = roomName(m.conversationId);
          return (
            <Pressable
              key={m.id}
              style={rowStyle}
              onPress={() => onOpen(m.conversationId, m.id)}
              accessibilityRole="button"
              accessibilityLabel={`${where}${sender ? `, from ${sender}` : ""}: ${plain || "Attachment"}`}
              accessibilityHint="Opens the original message."
            >
              <Box style={connectStyle.conversationText}>
                <Text style={connectStyle.sectionTitle}>{where}</Text>
                {!!sender && <Text style={ui.subtitle}>{sender}</Text>}
                <Text style={ui.body} numberOfLines={3}>
                  {snippet.clippedStart ? "… " : ""}
                  {plain ? snippet.segments.map((s, i) => (s.match ? <Text key={i} style={searchMark}>{s.text}</Text> : s.text)) : "Attachment"}
                  {snippet.clippedEnd ? " …" : ""}
                </Text>
              </Box>
            </Pressable>
          );
        })}
      {view === "rooms" &&
        rooms.map((r) => (
          <Pressable
            key={r.id}
            style={rowStyle}
            onPress={() => onOpen(r.id)}
            accessibilityRole="button"
            accessibilityLabel={`${r.title}, ${r.joined ? "joined" : "not joined"}${r.archived ? ", archived" : ""}`}
            accessibilityHint="Opens the room."
          >
            <Box style={connectStyle.conversationText}>
              <Text style={connectStyle.sectionTitle}>{marked(r.title, terms)}</Text>
              <Text style={ui.subtitle}>
                {[
                  r.public ? "Public channel" : r.kind === "channel" ? "Private channel" : "Conversation",
                  r.joined ? "Joined" : "Not joined",
                  r.archived ? "Archived" : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              {!!r.topic && <Text style={ui.body} numberOfLines={2}>{r.topic}</Text>}
            </Box>
          </Pressable>
        ))}
      {view === "people" &&
        found.map((p) => (
          <Pressable
            key={p.id}
            style={rowStyle}
            onPress={() => {
              const text = `from:"${p.name}"`;
              setMode("messages");
              setQ(text);
              searchFor("messages", text);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${p.name}${p.title ? `, ${p.title}` : ""}`}
            accessibilityHint="Finds their messages."
          >
            <PersonAvatar name={p.name} />
            <Box style={connectStyle.conversationText}>
              <Text style={ui.name}>{marked(p.name, terms)}</Text>
              <Text style={ui.subtitle}>{p.title ? `${p.title} · ` : ""}Find their messages</Text>
            </Box>
          </Pressable>
        ))}
      {!!next && !searching && !error && (
        <Action
          title="Load more results"
          onPress={() => searchFor(view as SearchMode, asked, next)}
        />
      )}
      {searching && (
        <Text style={ui.subtitle} accessibilityLiveRegion="polite">
          {view === "rooms" ? "Checking rooms…" : view === "people" ? "Checking people…" : "Checking messages…"}
        </Text>
      )}
      {!!(view && !count && !error && !searching) && (
        <Text style={ui.subtitle}>
          {view === "rooms" ? "No rooms found." : view === "people" ? "No people found." : "No accessible messages."}
        </Text>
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
          <Action title="Retry message search" onPress={() => retry.current()} />
        </Box>
      )}
    </Sheet>
  );
}
type SearchMode = "messages" | "rooms" | "people";
type ListedMessage = { id: string; body: string; conversationId: string; automation?: MessageAutomation };
const searchMark = { fontWeight: "700" as const, backgroundColor: colors.accentSoft, color: colors.text };
