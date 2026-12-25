// M7-T11: the tab Chat: invitations, one search, filters and the chats (screens/Chats.html).
import { router } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View, type ListRenderItemInfo } from "react-native";
import { noticeText } from "../../../../../shared/communication/offline";
import { withFavoriteRooms } from "../../../../../shared/communication/spaces";
import { client } from "../../../client";
import { useConnectCapabilities } from "../../../messageFormat";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { FilterChip } from "../../../ui/FilterChip";
import { useFloatingSpace, FloatingButton } from "../../../ui/FloatingButton";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SearchField } from "../../../ui/SearchField";
import { color, space, text } from "../../../ui/theme";
import { BasePage, OverPage, OverPages } from "../../../ui/OverPage";
import { isOffline, PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWaitingNotices } from "../../shell/useWaitingItems";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { ScheduledMessagesScreen } from "../later/ScheduledMessagesScreen";
import { useChatList, type ListedChat } from "../logic/useChatList";
import { SavedMessagesScreen } from "../saved/SavedMessagesScreen";
import { ChatListMenuSheet, type ChatListTool } from "./ChatListMenuSheet";
import { ChatRow } from "./ChatRow";
import { chatRowInfo, listChats, LIST_FILTERS, type AnyChat, type ListFilter } from "./chatRows";
import { InvitationCard } from "./InvitationCard";
import { InvitationLinkSheet } from "./InvitationLinkSheet";
import { MessageFiltersSheet } from "./MessageFiltersSheet";
import { SearchResults } from "./SearchResults";
import { useInvitations } from "./useInvitations";
import { useListSearch } from "./useListSearch";

export type ChatListScreenProps = {
  room?: string; // "Search in chat": the search starts in this chat
  onOpenSpaces: () => void; // the page with spaces, channels and groups
};

const EMPTY: Record<ListFilter, string> = {
  all: "No chats yet",
  unread: "No unread chats",
  people: "No chats with one person",
  groups: "No groups",
};
const keyOf = (chat: AnyChat) => chat.id;

/** The page of one person in one company: chats and typed words never go with a switch. */
export function ChatListScreen(props: ChatListScreenProps) {
  const { company, session, policyEpoch } = useWorkspace();
  return <ChatListPage key={`${company}:${session?.user.id}:${policyEpoch}`} {...props} />;
}

function ChatListPage({ room, onOpenSpaces }: ChatListScreenProps) {
  const underButton = { paddingBottom: useFloatingSpace() };
  const w = useWorkspace();
  const { company } = w;
  const userId = w.session?.user.id ?? "";
  const say = useMessage();
  const { strip } = useConnection("chats");
  const offline = isOffline(strip);
  const capabilities = useConnectCapabilities(company, userId);

  // The unread numbers are read again every 15 seconds. Only a pull of the person may show an error card
  const pulled = useRef(false);
  const setError = useCallback((next: unknown) => {
    if (pulled.current && typeof next === "string" && next)
      say({ kind: "failed", title: "Chats not updated", detail: next });
  }, [say]);
  const list = useChatList({ ...w, setError });
  async function refresh() {
    pulled.current = true;
    await list.refresh();
    pulled.current = false;
  }

  // Before the first answer of the server `work` has no chats yet
  const ready = !!w.work && w.dataAt !== null;
  const people = w.work?.people ?? w.saved?.home.data.people ?? [];
  const chats: readonly AnyChat[] = ready
    ? withFavoriteRooms(w.conversations as ListedChat[], list.nav)
    : (w.saved?.chats?.data.rows ?? []);
  const infoOf = (chat: AnyChat) =>
    chatRowInfo(chats.find(({ id }) => id === chat.id) ?? chat, {
      people, me: userId, spaces: list.nav.spaces, summary: list.summaries[chat.id],
    });

  const [filter, setFilter] = useState<ListFilter>("all");
  const [typing, setTyping] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [menu, setMenu] = useState(false);
  const [tool, setTool] = useState<ChatListTool | "">("");
  const search = useListSearch({
    company, userId, policyEpoch: w.policyEpoch, people, chats,
    online: ready && w.foreground && !offline,
    startChat: room,
  });
  const { filters, active } = search;
  const rows = active ? [] : listChats(chats, filter, list.unread, (id) => list.summaries[id]?.latestAt);

  function open(id: string, messageId?: string) {
    setTool("");
    // The chat page shows only the selected chat
    w.select(id);
    router.push({ pathname: "/chat/[id]", params: { id, company, ...(messageId ? { messageId } : {}) } });
  }
  const invitations = useInvitations({
    company,
    userId,
    onJoined: (id) => {
      void w.refresh().catch(() => {});
      open(id);
    },
  });
  const { notices, dismiss } = useWaitingNotices();
  const newChat = () => router.push({ pathname: "/chat/new", params: { company } });

  const chosenChat = filters.chatId && infoOf({ id: filters.chatId, title: "", kind: "" }).name;
  const chosenPerson = filters.personId && (people.find(({ id }) => id === filters.personId)?.name ?? "Person");
  const chosen = [
    chosenPerson && { label: chosenPerson, off: { personId: "" } },
    chosenChat && { label: chosenChat, off: { chatId: "" } },
    filters.hasFile && { label: "Has a file", off: { hasFile: false } },
    filters.day && { label: filters.day, off: { day: "" } },
  ].filter((one) => !!one);

  const head = (
    <>
      <View style={styles.head}>
        {notices.map((notice) => (
          <Notice
            key={notice.id}
            text={noticeText(notice)}
            action={{ label: "OK", spokenLabel: "OK, close this note", onPress: () => dismiss(notice.id) }}
          />
        ))}
        {invitations.rows.map((invitation) => (
          <InvitationCard
            key={invitation.id}
            invitation={invitation}
            busy={invitations.busy === invitation.id}
            onJoin={() => void invitations.join(invitation.id)}
            onDecline={() => void invitations.decline(invitation.id)}
          />
        ))}
        {/* The focus of the field goes up to this view */}
        <View onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}>
          <SearchField
            label="Find a chat or message"
            value={search.text}
            onChange={search.setText}
            onSubmit={search.remember}
          />
        </View>
        {typing || active ? (
          <View style={styles.chips}>
            <FilterChip
              label="Filters"
              icon={icons.filters}
              spokenLabel={search.filterCount ? `Filters, ${search.filterCount} set` : "Filters"}
              testID="chat-filters"
              onPress={() => setFiltering(true)}
            />
            {chosen.map(({ label, off }) => (
              <FilterChip
                key={Object.keys(off)[0]}
                label={label}
                on
                spokenLabel={`Filter: ${label}`}
                onPress={() => search.setFilters({ ...filters, ...off })}
              />
            ))}
          </View>
        ) : null}
        {typing && !active && search.recent.length ? (
          <View style={styles.recent}>
            <Text accessibilityRole="header" style={styles.label}>
              Last searches
            </Text>
            <View style={styles.chips}>
              {search.recent.map((words) => (
                <FilterChip
                  key={words}
                  label={words}
                  icon={icons.history}
                  spokenLabel={`Search again: ${words}`}
                  onPress={() => search.setText(words)}
                />
              ))}
            </View>
          </View>
        ) : null}
        {active ? null : <ChoiceSwitch label="Show chats" options={LIST_FILTERS} value={filter} onChange={setFilter} />}
      </View>
      {active ? (
        <SearchResults
          search={search}
          offline={offline}
          people={people}
          infoOf={infoOf}
          onOpenChat={(id, messageId) => {
            search.remember();
            open(id, messageId);
          }}
          onOpenPerson={(id) => {
            search.remember();
            router.push({ pathname: "/people/[id]", params: { id, company } });
          }}
        />
      ) : null}
    </>
  );

  const scope = { serverOrigin: client.endpoint, companyId: company, userId };
  const renderItem = ({ item, index }: ListRenderItemInfo<AnyChat>) => (
    <ChatRow chat={infoOf(item)} scope={scope} onPress={() => open(item.id)} first={index === 0} />
  );

  const empty = active ? undefined : chats.length ? (
    <ScreenState
      icon={icons.chat}
      title={EMPTY[filter]}
      detail="Show all chats to see the others."
      action={{ label: "Show all", icon: icons.chat, onPress: () => setFilter("all") }}
    />
  ) : ready || w.saved?.chats ? (
    <ScreenState
      icon={icons.chat}
      title={EMPTY.all}
      detail={list.canStart ? "Write to a person of your company." : "Chats that you can read stand here."}
      action={list.canStart ? { label: "New chat", icon: icons.newChat, onPress: newChat } : undefined}
    />
  ) : w.error ? (
    <ScreenState
      icon={icons.failed}
      title="We could not load the chats"
      detail="Check your internet, then try again."
      action={{ label: "Try again", icon: icons.retry, onPress: () => void refresh() }}
    />
  ) : (
    <Loading label="Loading your chats" />
  );

  return (
    <OverPages>
      <BasePage>
    <PageFrame
      page="/chats"
      title="Chat"
      saved="chats"
      offlineTitle="Chats need internet"
      scroll={false}
      actions={
        ready
          ? [{ icon: icons.moreActions, label: "More for chats", testID: "chat-more", onPress: () => setMenu(true) }]
          : undefined
      }
      floating={
        // An empty list has the button in its middle
        list.canStart && chats.length ? (
          <FloatingButton main={{ label: "New chat", icon: icons.newChat, testID: "chat-new-button", onPress: newChat }} />
        ) : undefined
      }
    >
      <FlatList
        testID="chat-list"
        style={styles.fill}
        data={rows}
        keyExtractor={keyOf}
        renderItem={renderItem}
        ListHeaderComponent={head}
        ListEmptyComponent={empty}
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.list, list.canStart && underButton]}
        onEndReached={() => {
          if (ready && w.listMore && !active) w.loadMoreConversations();
        }}
        refreshControl={
          <RefreshControl
            refreshing={list.refreshing}
            onRefresh={() => void refresh()}
            tintColor={color.sub}
            colors={[color.ink]}
          />
        }
      />
      <MessageFiltersSheet
        open={filtering}
        onClose={() => setFiltering(false)}
        filters={filters}
        onChange={search.setFilters}
        people={people}
        chats={chats}
        timeZone={w.work?.company.timezone || "Asia/Kolkata"}
      />
      <ChatListMenuSheet
        open={menu}
        onClose={() => setMenu(false)}
        scheduled={!!capabilities?.scheduledSend}
        onChoose={(next) => {
          setMenu(false);
          if (next === "spaces") onOpenSpaces();
          else setTool(next);
        }}
      />
      {tool === "link" ? (
        <InvitationLinkSheet
          company={company}
          busy={invitations.busy === "link"}
          onJoin={invitations.joinWithToken}
          onClose={() => setTool("")}
        />
      ) : null}
    </PageFrame>
      </BasePage>
      {tool === "saved" || tool === "scheduled" ? (
        <OverPage>
          {tool === "saved" ? (
            <SavedMessagesScreen onBack={() => setTool("")} onOpen={open} />
          ) : (
            <ScheduledMessagesScreen onBack={() => setTool("")} onOpenChat={open} />
          )}
        </OverPage>
      ) : null}
    </OverPages>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  head: { paddingTop: space.wide, paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.md },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  recent: { gap: space.sm },
  label: { ...text.label, color: color.sub },
});
