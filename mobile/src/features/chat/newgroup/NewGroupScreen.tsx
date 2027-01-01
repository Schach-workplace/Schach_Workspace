// No drawing: follows NewChat
// M7-T12.2 (G-CHAT-C05): a group: a name and several people. New conversation shows it for the side Group and gives
// its switch as `head`, so both sides look like one page.
import { router } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { FlatList, StyleSheet, Text, View, type ListRenderItemInfo } from "react-native";
import { EMPTY_NAV } from "../../../../../shared/communication/spaces";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Field } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { RadioRow } from "../../../ui/RadioRow";
import { ScreenState } from "../../../ui/ScreenState";
import { SearchField } from "../../../ui/SearchField";
import { color, space, text } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useNewChat } from "../logic/useNewChat";

export const MAX_GROUP_PEOPLE = 100;

export type NewGroupScreenProps = { head?: ReactNode };

type Person = { id: string; name: string; title?: string };
const keyOf = ({ id }: Person) => id;

export function NewGroupScreen(props: NewGroupScreenProps) {
  const { company, session } = useWorkspace();
  return <NewGroupPage key={`${company}:${session?.user.id}`} {...props} />;
}

function NewGroupPage({ head }: NewGroupScreenProps) {
  const w = useWorkspace();
  const { company } = w;
  const say = useMessage();
  const { strip } = useConnection();
  const [tried, setTried] = useState(false);
  const made = useRef(""); // the new group
  const chat = useNewChat(w, {
    nav: EMPTY_NAV,
    initial: null,
    onOpen: (id) => {
      made.current = id;
    },
  });
  // The logic starts with one person
  if (chat.kind !== "group") chat.setKind("group");
  const { freePage, question } = useLeaveQuestion(!!chat.title.trim() || chat.ids.length > 0, () => undefined);

  const count = chat.ids.length;
  const chosen = `${count} ${count === 1 ? "person" : "people"} chosen`;
  const missing = !chat.title.trim()
    ? { title: "Name is missing", detail: "Give the group a name." }
    : !count
      ? { title: "No people chosen", detail: "Choose one person or more." }
      : null;

  function toggle(id: string) {
    if (chat.busy) return;
    if (count >= MAX_GROUP_PEOPLE && !chat.ids.includes(id)) {
      say({ kind: "missing", title: `${MAX_GROUP_PEOPLE} people is the most`, detail: "You can add others later." });
      return;
    }
    chat.toggle(id);
  }
  async function create() {
    if (missing) {
      setTried(true);
      say({ kind: "missing", ...missing });
      return;
    }
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "Group not made", detail: "You are offline. Try again when you have internet." });
      return;
    }
    await chat.create();
    const id = made.current;
    if (!id) return; // the reason stands above the list
    made.current = "";
    freePage();
    w.select(id);
    router.replace({ pathname: "/chat/[id]", params: { id, company } });
  }

  const page = { page: "/chat/new", title: "New conversation", offlineTitle: "A new chat needs internet" };
  if (!w.work && !w.company)
    return (
      <PageFrame {...page}>
        <Loading label="Loading the people" />
      </PageFrame>
    );
  if (w.work?.me.role === "viewer")
    return (
      <PageFrame {...page}>
        <ScreenState
          icon={icons.notAllowed}
          title="You can only read chats"
          detail="Ask an admin of your company for the right to write."
        />
      </PageFrame>
    );

  const renderItem = ({ item }: ListRenderItemInfo<Person>) => (
    <RadioRow
      multiple
      label={item.name}
      detail={item.title || undefined}
      selected={chat.ids.includes(item.id)}
      onPress={() => toggle(item.id)}
    />
  );
  return (
    <PageFrame
      {...page}
      scroll={false}
      strip={
        <ActionStrip note={count && !missing ? chosen : missing?.title} noteIcon={missing ? icons.record : icons.people}>
          <Button
            label="Create"
            kind="primary"
            icon={icons.check}
            busy={chat.busy}
            busyLabel="Creating…"
            spokenLabel="Create group"
            testID="group-create"
            onPress={() => void create()}
          />
        </ActionStrip>
      }
    >
      {/* Outside of the list: a field in the head of a list can lose the keyboard */}
      <View style={styles.head}>
        {head}
        <Field
          label="Group name"
          required
          maxLength={120}
          value={chat.title}
          editable={!chat.busy}
          onChangeText={chat.setTitle}
          error={tried && !chat.title.trim() ? "Give the group a name." : undefined}
          testID="group-name"
        />
        <SearchField label="Find a person" value={chat.search} onChange={chat.setSearch} />
        <Text accessibilityLiveRegion="polite" style={styles.count}>
          {chosen}
        </Text>
        {chat.error ? <Notice kind="red" text={chat.error} /> : null}
        {chat.readPeopleAgain ? (
          <Notice
            kind="grey"
            text="Not all people of your company could be read."
            action={{ label: "Try again", onPress: chat.readPeopleAgain }}
          />
        ) : null}
      </View>
      <FlatList<Person>
        testID="group-people"
        style={styles.fill}
        contentContainerStyle={styles.list}
        data={chat.people}
        extraData={chat.ids}
        keyExtractor={keyOf}
        renderItem={renderItem}
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          chat.searching ? (
            <ScreenState
              icon={icons.search}
              title="No person found"
              detail="Try another name."
              action={{ label: "Clear", icon: icons.close, onPress: () => chat.setSearch("") }}
            />
          ) : (
            <ScreenState icon={icons.people} title="No people yet" detail="The people of your company stand here." />
          )
        }
      />
      {question}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  head: { paddingTop: space.wide, paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.md },
  count: { ...text.meta, color: color.sub },
});
