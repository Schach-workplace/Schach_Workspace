import { attributedAuthor, automatedLabel } from "../../shared/communication/attribution";
import { connectStyle, conversationType } from "./ConnectPresentation";
import { conversationDisplayName as conversationName } from "../../shared/communication/identity";
import { useState } from "react";
import { FlatList, RefreshControl, type ViewStyle } from "react-native";
import { Text, TextInput, Box, Pressable } from "./GluestackUI";
import { router } from "expo-router";
import { highlightSegments, searchSnippet } from "../../shared/communication/search";
import { EXTERNAL_CHANNEL_BADGE, externalAuthorName } from "../../shared/communication/externalChannels";
import { Page, useWorkspace } from "./Workspace";
import { Action, PersonAvatar, Sheet, ui } from "./ConnectUI";
import { copy as copyStyle } from "./copy";
import { colors, metrics, space } from "./mobileTheme";
import { CreateSpaceSheet, ManageSpaceSheet } from "./SpaceSheets";
import {
  CHANNEL_TYPE_HINTS,
  CHANNEL_TYPE_LABELS,
  roomSubtitle,
  type NavSection,
  type NavSnapshot,
} from "../../shared/communication/spaces";
import { CHAT_FILTERS, useChatList } from "./features/chat/logic/useChatList";
import { useChatSearch } from "./features/chat/logic/useChatSearch";
import { useNewChat, type NewChatPlace } from "./features/chat/logic/useNewChat";
import { FilterBar, ScreenHeading } from "./MobileUI";
import { RoomInvitationsInbox } from "./RoomMembership";
import { OfflineNotices } from "./QueuedMessages";
import { ScheduledOverviewSheet } from "./ScheduledList";
import { useConnectCapabilities } from "./messageFormat";

// The logic is in features/chat/logic (useChatList, useNewChat, useChatSearch); this is only the old view.
// T019: rooms grouped by the shared navigation order (favorites, spaces and
// their categories, channels, groups, direct messages).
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
  const list = useChatList(w);
  const { nav, reloadNav, query, filter, filtering, unread, summaries, attempted } = list;
  const [creating, setCreating] = useState(false);
  // T019: "New channel" from a space or category header preselects it.
  const [target, setTarget] = useState<NewChatPlace | null>(null);
  const [search, setSearch] = useState(false);
  // T027: every room's scheduled messages (also rooms the user lost).
  const [scheduled, setScheduled] = useState(false);
  const capabilities = useConnectCapabilities(w.company, w.session?.user.id ?? "");
  // T019 review item 5: space administration on mobile.
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [managing, setManaging] = useState("");
  const canStartConversation = list.canStart;
  function open(id: string, messageId?: string) {
    w.select(id);
    router.push({
      pathname: "/chat/[id]",
      params: { id, company: w.company, messageId },
    });
  }
  const managedSpace = managing ? nav.spaces.find((s) => s.id === managing) : undefined;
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
          onPress={() => list.toggleSection(section)}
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
          nav.spaces.find((s) => s.id === section.spaceId)?.canManage && (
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
                value={list.search}
                onChangeText={list.setSearch}
              />
            </Box>
            <FilterBar
              tabs
              label="Conversation filter"
              options={CHAT_FILTERS}
              value={filter}
              onChange={list.setFilter}
            />
            <Box style={connectStyle.summary}>
              <Box style={connectStyle.field}>
                <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={connectStyle.sectionTitle}>
                  {filter === "unread"
                    ? "Unread conversations"
                    : query
                      ? "Search results"
                      : "Conversations"}{" "}
                  · {list.found}
                </Text>
                {list.unreadCount > 0 && filter !== "unread" && (
                  <Text style={connectStyle.support}>
                    {list.unreadCount} with unread messages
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
              {nav.canCreateSpace && (
                <Action title="New space" quiet onPress={() => setCreatingSpace(true)} />
              )}
            </Box>
          </Box>
        }
        data={list.items}
        keyExtractor={(item) => item.key}
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />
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
            {!list.found && (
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
                    onPress={list.clearFilters}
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
          nav={nav}
          initial={target}
          onClose={() => {
            setCreating(false);
            setTarget(null);
          }}
          onOpen={(id) => {
            setCreating(false);
            setTarget(null);
            void reloadNav();
            open(id);
          }}
        />
      )}
      {creatingSpace && (
        <CreateSpaceSheet
          onClose={() => setCreatingSpace(false)}
          onCreated={() => {
            setCreatingSpace(false);
            void reloadNav();
          }}
        />
      )}
      {managedSpace && (
        <ManageSpaceSheet
          space={managedSpace}
          nav={nav}
          onChanged={reloadNav}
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
  initial: NewChatPlace | null;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const w = useWorkspace();
  const chat = useNewChat(w, { nav, initial, onOpen });
  const { kind, ids, channelKind, publicChannel, forum, spaces, spaceId, categories, categoryId, people, busy, error } = chat;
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
          disabled={!chat.ready}
          onPress={() => void chat.create()}
        />
      )}
    >
      <Box style={ui.row}>
        {([
          ["dm", "Direct message"],
          ["group", "Group"],
          ["channel", "Channel"],
        ] as const).map(([value, label]) => (
          <Action
            key={value}
            title={label}
            disabled={busy}
            selected={kind === value}
            onPress={() => chat.setKind(value)}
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
            value={chat.title}
            onChangeText={chat.setTitle}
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
                onPress={() => chat.setChannelKind(type)}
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
            onPress={() => chat.setForum(!forum)}
          />
          {forum && (
            <TextInput
              placeholderTextColor={colors.secondary}
              accessibilityLabel="Topic tags (optional, comma-separated)"
              placeholder="Topic tags, e.g. question, bug, idea"
              maxLength={600}
              style={[ui.input, connectStyle.search]}
              editable={!busy}
              value={chat.tagText}
              onChangeText={chat.setTagText}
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
            value={chat.topic}
            onChangeText={chat.setTopic}
          />
          {spaces.length > 0 && (
            <>
              <Text accessibilityRole="header" style={connectStyle.sectionTitle}>Space</Text>
              <Box style={ui.row}>
                <Action
                  title="No space"
                  selected={!spaceId}
                  disabled={busy}
                  onPress={() => chat.setSpaceId("")}
                />
                {spaces.map((s) => (
                  <Action
                    key={s.id}
                    title={s.name}
                    selected={spaceId === s.id}
                    disabled={busy}
                    onPress={() => chat.setSpaceId(s.id)}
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
                  onPress={() => chat.setCategoryId("")}
                />
                {categories.map((c) => (
                  <Action
                    key={c.id}
                    title={c.name}
                    selected={categoryId === c.id}
                    disabled={busy}
                    onPress={() => chat.setCategoryId(c.id)}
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
          value={chat.search}
          editable={!busy}
          onChangeText={chat.setSearch}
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
          {chat.searching ? "No people match your search." : "No people are available to add."}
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
            onPress={() => (kind === "dm" ? void chat.create([p.id]) : chat.toggle(p.id))}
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
  const search = useChatSearch(w, conversation);
  const { text: q, mode, view, onlyHere, rows, hits, rooms, found, count, terms, note, error, searching, recent, hasMore } = search;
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
            onPress={() => search.setMode(kind)}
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
          onChangeText={search.setText}
          onSubmitEditing={() => search.submit()}
        />
      </Box>
      <Box style={ui.row}>
        <Action
          title="Search"
          primary
          disabled={!q.trim() || searching}
          onPress={() => search.submit()}
        />
        {mode === "messages" && !!conversation && (
          <Action
            title={onlyHere ? "This conversation only ✓" : "This conversation only"}
            disabled={searching}
            onPress={search.toggleOnlyHere}
          />
        )}
        <Action
          title="Saved & reminders"
          disabled={searching}
          onPress={search.openSaved}
        />
        {!!conversation && (
          <Action
            title="Pins"
            disabled={searching}
            onPress={search.openPins}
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
                onPress={() => search.searchAgain(text)}
              />
            ))}
          </Box>
        </Box>
      )}
      {!!view && !searching && !error && (
        <Box style={connectStyle.field}>
          <Text
            accessibilityRole="header"
            accessibilityLabel={`${resultHeading}: ${count}${hasMore ? " or more" : ""} ${noun}`}
            style={connectStyle.sectionTitle}
          >
            {resultHeading} · {count}
            {hasMore ? "+" : ""}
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
            onPress={() => search.searchPerson(p.name)}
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
      {hasMore && !searching && !error && (
        <Action
          title="Load more results"
          onPress={search.loadMore}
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
          <Action title="Retry message search" onPress={search.retry} />
        </Box>
      )}
    </Sheet>
  );
}
const searchMark = { fontWeight: "700" as const, backgroundColor: colors.accentSoft, color: colors.text };
