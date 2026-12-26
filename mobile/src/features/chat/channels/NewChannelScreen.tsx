// No drawing: follows NewExpense
// M7-T17.2 (G-CHAT-C01): a new channel: kind, name, topic, place, topics, people.
import { router } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import type { ChannelType } from "../../../../../shared/communication/spaces";
import { parseTagText } from "../../../../../shared/communication/threads";
import { useConnectNav } from "../../../navStore";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { Field, FieldFrame } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { PersonPicker } from "../../../ui/PersonPicker";
import { RadioRow } from "../../../ui/RadioRow";
import { ScreenState } from "../../../ui/ScreenState";
import { space } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { useNewChat } from "../logic/useNewChat";
import { CHANNEL_WORDS } from "../settings/ChatAdminRows";
import { ForumFields, PlaceFields } from "./ChannelSettingsParts";

export type NewChannelScreenProps = { spaceId?: string; categoryId?: string }; // where it starts

const page = { page: "/chat/channel", title: "New channel", offlineTitle: "A new channel needs internet" };
const TYPES: readonly ChannelType[] = ["standard", "private", "announcement"];

export function NewChannelScreen(props: NewChannelScreenProps) {
  const { company, session, work } = useWorkspace();
  if (!work)
    return (
      <PageFrame {...page}>
        <Loading label="Loading the people" />
      </PageFrame>
    );
  if (work.me.role === "viewer")
    return (
      <PageFrame {...page}>
        <ScreenState
          icon={icons.notAllowed}
          title="You can only read chats"
          detail="Ask an admin of your company for the right to write."
        />
      </PageFrame>
    );
  return <NewChannelPage key={`${company}:${session?.user.id}`} {...props} />;
}

function NewChannelPage({ spaceId, categoryId }: NewChannelScreenProps) {
  const w = useWorkspace();
  const { company } = w;
  const me = w.session?.user.id ?? "";
  const say = useMessage();
  const { strip } = useConnection();
  const { nav } = useConnectNav(company, me, w.foreground);
  const [people, setPeople] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const made = useRef(""); // the new channel
  const chat = useNewChat(w, {
    nav,
    initial: { spaceId, categoryId },
    onOpen: (id) => {
      made.current = id;
    },
  });
  const typed = !!(chat.title.trim() || chat.topic.trim() || people.length);
  const { freePage, question } = useLeaveQuestion(typed, () => undefined);

  const tagError = chat.forum ? parseTagText(chat.tagText).error : "";
  const problem = !chat.title.trim()
    ? { title: "Name is missing", detail: "Give the channel a name." }
    : !chat.publicChannel && !people.length
      ? { title: "No people chosen", detail: "A private channel needs one person or more." }
      : tagError
        ? { title: "Check the tags", detail: tagError }
        : null;

  async function create() {
    if (problem) {
      setTried(true);
      say({ kind: "missing", ...problem });
      return;
    }
    if (phoneOffline(strip)) {
      say({ kind: "failed", title: "Channel not made", detail: "You are offline. Try again when you have internet." });
      return;
    }
    await chat.create(people);
    const id = made.current;
    if (!id) return; // the reason stands at the top of the page
    made.current = "";
    freePage();
    w.select(id);
    router.replace({ pathname: "/chat/[id]", params: { id, company } });
  }

  return (
    <PageFrame
      {...page}
      testID="channel-form"
      strip={
        <ActionStrip note={problem?.title ?? "Ready to create"} noteIcon={icons.record}>
          <Button
            label="Create"
            kind="primary"
            icon={icons.check}
            busy={chat.busy}
            busyLabel="Creating…"
            spokenLabel="Create channel"
            testID="channel-create"
            onPress={() => void create()}
          />
        </ActionStrip>
      }
    >
      <View pointerEvents={chat.busy ? "none" : "auto"} style={styles.all}>
        {chat.error ? <Notice kind="red" text={chat.error} /> : null}
        <Field
          label="Name"
          required
          maxLength={120}
          value={chat.title}
          onChangeText={chat.setTitle}
          error={tried && !chat.title.trim() ? "Give the channel a name." : undefined}
          testID="channel-name"
        />
        <FieldFrame label="Kind" loose>
          <Card flush>
            <View accessibilityRole="radiogroup" accessibilityLabel="Kind">
              {TYPES.map((type) => (
                <RadioRow
                  key={type}
                  {...CHANNEL_WORDS[type]}
                  selected={chat.channelKind === type}
                  onPress={() => chat.setChannelKind(type)}
                />
              ))}
            </View>
          </Card>
        </FieldFrame>
        <Field
          label="Topic"
          help="One line under the name: what this channel is for."
          maxLength={250}
          value={chat.topic}
          onChangeText={chat.setTopic}
        />
        <PlaceFields
          spaces={chat.spaces}
          categories={chat.categories}
          spaceId={chat.spaceId}
          categoryId={chat.categoryId}
          onSpace={chat.setSpaceId}
          onCategory={chat.setCategoryId}
        />
        <PersonPicker
          label="People"
          required={!chat.publicChannel}
          icon={icons.people}
          multiple
          help={chat.publicChannel ? "Others can join by themselves." : undefined}
          people={(w.work?.people ?? [])
            .filter(({ id, active }) => active && id !== me)
            .map(({ id, name, title }) => ({ id, name, detail: title || undefined }))}
          value={people}
          onChange={setPeople}
          error={tried && !chat.publicChannel && !people.length ? "Choose one person or more." : undefined}
        />
        <ForumFields
          on={chat.forum}
          onChange={chat.setForum}
          tags={chat.tagText}
          onTags={chat.setTagText}
          error={tagError || undefined}
        />
      </View>
      {question}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  all: { paddingTop: space.lg, paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.fields },
});
