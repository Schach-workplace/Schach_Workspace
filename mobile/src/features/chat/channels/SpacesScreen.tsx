// No drawing: follows Chats
// M7-T17.1 (G-CHAT-B02): all chats in their places: favourites first, then each space with its categories, channels,
// groups and people. Each part opens and closes, and the server remembers it. The menu of a space is for its people.
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, RefreshControl, StyleSheet, type ListRenderItemInfo } from "react-native";
import {
  compareSpaces,
  NAV_SECTION_TITLES,
  type NavRow,
  type NavSection,
} from "../../../../../shared/communication/spaces";
import { client } from "../../../client";
import { useFloatingSpace, FloatingButton } from "../../../ui/FloatingButton";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { MenuRow } from "../../../ui/MenuRow";
import { ScreenState } from "../../../ui/ScreenState";
import { Sheet } from "../../../ui/Sheet";
import { TextButton } from "../../../ui/TextButton";
import { color, size, stroke } from "../../../ui/theme";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { ChatRow } from "../list/ChatRow";
import { chatRowInfo } from "../list/chatRows";
import { useChatList, type ListedChat } from "../logic/useChatList";

type Row = NavRow<ListedChat>;
const keyOf = ({ key }: Row) => key;

const TITLES: Partial<Record<NavSection["kind"], string>> = {
  favorites: "Favourites",
  channels: NAV_SECTION_TITLES.channels,
  groups: NAV_SECTION_TITLES.groups,
  direct: "People",
};
const titleOf = ({ kind, title, icon }: NavSection) => TITLES[kind] ?? [icon, title].filter(Boolean).join(" ");

export function SpacesScreen() {
  const { company, session, policyEpoch } = useWorkspace();
  return <SpacesPage key={`${company}:${session?.user.id}:${policyEpoch}`} />;
}

function SpacesPage() {
  const underButton = { paddingBottom: useFloatingSpace() };
  const w = useWorkspace();
  const { company } = w;
  const userId = w.session?.user.id ?? "";
  const list = useChatList(w);
  const { nav, items, canStart } = list;
  const [menu, setMenu] = useState<NavSection | "page" | null>(null); // a space or category, or the whole page
  const archived = nav.spaces.filter((one) => one.archived && one.canManage).sort(compareSpaces);
  const section = menu === "page" ? null : menu;
  const inSpace = (one: NavSection) => one.kind === "space" || one.kind === "category";

  function go(address: "/chat/space" | "/chat/channel", params: Record<string, string> = {}) {
    setMenu(null);
    router.push({ pathname: address, params: { company, ...params } });
  }
  function open(id: string) {
    w.select(id); // the chat page shows only the selected chat
    router.push({ pathname: "/chat/[id]", params: { id, company } });
  }

  const scope = { serverOrigin: client.endpoint, companyId: company, userId };
  const renderItem = ({ item, index }: ListRenderItemInfo<Row>) => {
    if (item.type === "room")
      return (
        <ChatRow
          chat={chatRowInfo(item.room, {
            people: w.work?.people ?? [],
            me: userId,
            spaces: nav.spaces,
            summary: list.summaries[item.room.id],
          })}
          scope={scope}
          onPress={() => open(item.room.id)}
        />
      );
    const one = item.section;
    const Arrow = one.collapsed ? icons.open : icons.expand;
    const title = titleOf(one);
    return (
      <ListRow
        first={!index}
        title={title}
        second={item.depth === 1 ? "Category" : one.kind === "space" ? "Space" : undefined}
        lead={<Arrow size={size.icon} color={color.ink} strokeWidth={stroke.icon} />}
        trail={<></>}
        end={
          inSpace(one) && canStart && (one.canManage || one.canCreateChannel) ? (
            <TextButton label="More" spokenLabel={`More for ${title}`} onPress={() => setMenu(one)} />
          ) : undefined
        }
        spokenLabel={`${title}, ${one.collapsed ? "closed" : "open"}`}
        onPress={() => list.toggleSection(one)}
        testID="chat-section"
      />
    );
  };

  return (
    <PageFrame
      page="/chat/spaces"
      title="Spaces and channels"
      offlineTitle="Spaces need internet"
      scroll={false}
      actions={
        nav.canCreateSpace || archived.length
          ? [{ icon: icons.moreActions, label: "More for spaces", testID: "spaces-more", onPress: () => setMenu("page") }]
          : undefined
      }
      floating={
        canStart ? (
          <FloatingButton
            main={{ label: "New channel", icon: icons.add, testID: "channel-new", onPress: () => go("/chat/channel") }}
          />
        ) : undefined
      }
    >
      <FlatList<Row>
        testID="spaces-list"
        style={styles.fill}
        contentContainerStyle={[styles.list, canStart && underButton]}
        data={items}
        keyExtractor={keyOf}
        renderItem={renderItem}
        initialNumToRender={16}
        onEndReached={() => {
          if (w.listMore) w.loadMoreConversations();
        }}
        refreshControl={
          <RefreshControl
            refreshing={list.refreshing}
            onRefresh={() => {
              void list.refresh();
              void list.reloadNav();
            }}
            tintColor={color.sub}
            colors={[color.ink]}
          />
        }
        ListEmptyComponent={
          w.work ? (
            <ScreenState
              icon={icons.chat}
              title="No channels yet"
              detail="A channel is a chat about one thing, for example a project."
            />
          ) : (
            <Loading label="Loading your spaces" />
          )
        }
      />
      <Sheet
        open={!!menu}
        title={section ? titleOf(section) : "Spaces"}
        onClose={() => setMenu(null)}
      >
        {section?.canCreateChannel ? (
          <MenuRow
            icon={icons.add}
            label="New channel here"
            onPress={() =>
              go("/chat/channel", {
                spaceId: section.spaceId ?? "",
                ...(section.categoryId ? { categoryId: section.categoryId } : {}),
              })
            }
          />
        ) : null}
        {section?.canManage ? (
          <MenuRow
            icon={icons.edit}
            label="Manage space"
            detail="Name, people, categories and archive"
            onPress={() => go("/chat/space", { id: section.spaceId ?? "" })}
          />
        ) : null}
        {menu === "page" && nav.canCreateSpace ? (
          <MenuRow
            icon={icons.add}
            label="New space"
            detail="For a project, a department or a team"
            onPress={() => go("/chat/space")}
          />
        ) : null}
        {menu === "page"
          ? archived.map(({ id, name }) => (
              <MenuRow
                key={id}
                icon={icons.history}
                label={name}
                detail="Archived"
                onPress={() => go("/chat/space", { id })}
              />
            ))
          : null}
      </Sheet>
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { flexGrow: 1 }, // an empty state can stand in the middle
});
