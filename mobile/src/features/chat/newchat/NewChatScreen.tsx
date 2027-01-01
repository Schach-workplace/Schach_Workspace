// M7-T12: a new chat. Owner, 1 January 2027: one page as in WhatsApp, without the switch One person / Group of
// screens/NewChat.html. New group stands above the people and opens its own page (NewGroupScreen, G-CHAT-C05).
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, StyleSheet, Text, View, type ListRenderItemInfo } from "react-native";
import { EMPTY_NAV } from "../../../../../shared/communication/spaces";
import { Avatar } from "../../../ui/Avatar";
import { IconBox } from "../../../ui/IconBox";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { Notice } from "../../../ui/Notice";
import { ScreenState } from "../../../ui/ScreenState";
import { SearchField } from "../../../ui/SearchField";
import { SectionTitle } from "../../../ui/SectionTitle";
import { avatar, color, space, text } from "../../../ui/theme";
import { PageFrame } from "../../shell/PageFrame";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useNewChat } from "../logic/useNewChat";

type Person = { id: string; name: string; title?: string };
const keyOf = ({ id }: Person) => id;

// What the server says when one of the two has blocked the other. It must not tell who (G-CHAT-A12)
const DENIED = "Your role does not permit this action.";

export function NewChatScreen() {
  const { company, session } = useWorkspace();
  return <NewChatPage key={`${company}:${session?.user.id}`} />;
}

function NewChatPage() {
  const w = useWorkspace();
  const { company } = w;
  const [chosen, setChosen] = useState("");
  const chat = useNewChat(w, {
    nav: EMPTY_NAV,
    initial: null,
    // The server gives back the chat that is already there, so nobody gets a second one
    onOpen: (id) => {
      w.select(id);
      router.replace({ pathname: "/chat/[id]", params: { id, company } });
    },
  });
  const open = (id: string) => {
    if (chat.busy) return;
    setChosen(id);
    void chat.create([id]);
  };
  const viewer = w.work?.me.role === "viewer";

  const renderItem = ({ item, index }: ListRenderItemInfo<Person>) => (
    <ListRow
      look="tight"
      title={item.name}
      second={item.title || undefined}
      lead={<Avatar person={item} size={avatar.people} decorative />}
      trail={chat.busy && chosen === item.id ? <Text style={styles.opening}>Opening…</Text> : undefined}
      spokenLabel={[item.name, item.title, chat.busy && chosen === item.id && "Opening"].filter(Boolean).join(", ")}
      onPress={() => open(item.id)}
      first={index === 0}
      testID="new-chat-person"
    />
  );

  return (
    <PageFrame page="/chat/new" title="New conversation" offlineTitle="A new chat needs internet" scroll={false}>
      {!w.work ? (
        <Loading label="Loading the people" />
      ) : viewer ? (
        <ScreenState icon={icons.notAllowed} title="You can only read chats" detail="Ask an admin of your company for the right to write." />
      ) : (
        <>
          <View style={styles.head}>
            <SearchField label="Find a person" value={chat.search} onChange={chat.setSearch} />
            {chat.error ? (
              <Notice
                kind="red"
                text={chat.error === DENIED ? "You cannot write to this person." : chat.error}
                action={chat.error === DENIED ? undefined : { label: "Try again", onPress: () => open(chosen) }}
              />
            ) : null}
            {chat.readPeopleAgain ? (
              <Notice
                kind="grey"
                text="Not all people of your company could be read."
                action={{ label: "Try again", onPress: chat.readPeopleAgain }}
              />
            ) : null}
          </View>
          <FlatList<Person>
            testID="new-chat-people"
            style={styles.fill}
            contentContainerStyle={styles.list}
            data={chat.people}
            keyExtractor={keyOf}
            renderItem={renderItem}
            initialNumToRender={12}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            ListHeaderComponent={
              chat.searching ? undefined : (
                <>
                  <ListRow
                    first
                    title="New group"
                    second="Choose several people"
                    lead={<IconBox icon={icons.people} />}
                    onPress={() => router.push({ pathname: "/chat/new-group", params: { company } })}
                    testID="new-chat-group"
                  />
                  <SectionTitle title="People in your company" />
                </>
              )
            }
            ListEmptyComponent={
              chat.searching ? (
                <ScreenState
                  icon={icons.search}
                  title="No person found"
                  detail="Try another name."
                  action={{ label: "Clear", icon: icons.close, onPress: () => chat.setSearch("") }}
                />
              ) : (
                <ScreenState
                  icon={icons.people}
                  title="No people yet"
                  detail="The people of your company stand here."
                />
              )
            }
          />
        </>
      )}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  opening: { ...text.meta, color: color.sub },
  head: { paddingTop: space.wide, paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.md },
});
