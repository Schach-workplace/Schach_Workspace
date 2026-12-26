// No drawing: follows CompanySettings
// M7-T20.1 (G-CHAT-C15): name, topic, picture sign, place, who may write, forwarding, topics and archive.
// One Save sends only what really changed. Somebody else was faster: the new state comes, and this person decides again.
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { compareCategories, placementOptions } from "../../../../../shared/communication/spaces";
import { useConnectNav } from "../../../navStore";
import { ActionStrip } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { Card } from "../../../ui/Card";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { Field, FieldFrame } from "../../../ui/Field";
import { icons } from "../../../ui/icons";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { OnOff } from "../../../ui/OnOff";
import { RadioRow } from "../../../ui/RadioRow";
import { space } from "../../../ui/theme";
import { useLeaveQuestion } from "../../milestones/useLeaveQuestion";
import { phoneOffline } from "../../shell/connection";
import { PageFrame } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import { ForumFields, PlaceFields } from "../channels/ChannelSettingsParts";
import { NoRight, RoomState } from "./RoomState";
import { failedMessage, isConflict, useSend } from "./sending";
import { settingsChanges, settingsDraft, settingsProblem, type SettingsDraft } from "./settingsDraft";
import { isReady, useRoom, type ReadyRoom } from "./useRoom";

export type ChatSettingsScreenProps = { id: string };

const page = { page: "/chat/settings", title: "Chat settings", offlineTitle: "Chat settings need internet" };

export function ChatSettingsScreen({ id }: ChatSettingsScreenProps) {
  const w = useWorkspace();
  const room = useRoom(id);
  const [round, setRound] = useState(0);
  const [changed, setChanged] = useState(false); // by somebody else, while this page was open
  if (!isReady(room))
    return (
      <PageFrame {...page}>
        <RoomState room={room} />
      </PageFrame>
    );
  return (
    <SettingsPage
      key={[w.company, room.me, w.policyEpoch, id, round].join(":")}
      room={room}
      changedByOthers={changed}
      onAgain={(byOthers) => {
        setChanged(byOthers);
        setRound((old) => old + 1);
      }}
    />
  );
}

type SettingsPageProps = {
  room: ReadyRoom;
  changedByOthers: boolean;
  onAgain: (byOthers: boolean) => void; // starts with the state that was just read
};

function SettingsPage({ room, changedByOthers, onAgain }: SettingsPageProps) {
  const w = useWorkspace();
  const { strip } = useConnection();
  const say = useMessage();
  // Read once: a newer version must not change the fields while somebody types. The server says when it is old
  const [chat] = useState(room.conversation);
  const [draft, setDraft] = useState(() => settingsDraft(chat));
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const { busy, send } = useSend();
  const { nav } = useConnectNav(room.company, room.me, w.foreground);

  const { flags, manage, owner } = room;
  const channel = chat.kind === "channel";
  const direct = chat.kind === "dm";
  const mayName = manage && !direct;
  const mayDescribe = flags.editDetails && !room.reader && !direct;
  const mayPost = flags.setPostingPolicy && !room.reader && channel;
  const kind = channel ? ("channel" as const) : ("group" as const);
  const place = placementOptions(nav, { kind, spaceId: chat.spaceId }, { manage });
  const mayPlace = channel && !room.reader && place.placeable;
  // The space of today stays in the list, also when nothing new may be put there
  const spaces =
    place.space && !place.spaces.some(({ id }) => id === place.space?.id) ? [place.space, ...place.spaces] : place.spaces;
  const target = nav.spaces.find(({ id }) => id === draft.spaceId);
  const categories = target?.canManage
    ? nav.categories.filter(({ spaceId }) => spaceId === draft.spaceId).sort(compareCategories)
    : [];

  const changes = settingsChanges(draft, chat);
  const dirty = Object.keys(changes).length > 0;
  const problem = settingsProblem(draft, chat);
  const { freePage, question } = useLeaveQuestion(dirty, () => undefined);
  const set = (values: Partial<SettingsDraft>) => {
    if (!busy) setDraft((old) => ({ ...old, ...values }));
  };

  if (!(mayName || mayDescribe || mayPost || mayPlace || owner))
    return (
      <PageFrame {...page} subtitle={chat.title}>
        <NoRight detail="Only the owner and the moderators of this chat can change its settings." />
      </PageFrame>
    );

  function offline(title: string) {
    if (!phoneOffline(strip)) return false;
    say({ kind: "failed", title, detail: "You are offline. Try again when you have internet." });
    return true;
  }
  async function readAgain() {
    if (await room.reload()) onAgain(true);
    else
      say({
        kind: "failed",
        title: "Someone changed this chat",
        detail: "We could not load the new state. Check your internet.",
        action: { label: "Try again", onPress: () => void readAgain() },
      });
  }

  async function save() {
    if (problem) {
      setTried(true);
      say({ kind: "missing", title: problem.note, detail: problem.text });
      return;
    }
    if (!dirty) {
      say({ kind: "missing", title: "Nothing changed yet", detail: "Change something first, then save." });
      return;
    }
    if (offline("Not saved yet")) return;
    const answer = await send("save", () => room.patch(changes, chat.version));
    if (!answer) return;
    if (!answer.ok) {
      if (isConflict(answer.error)) await readAgain();
      else say(failedMessage(answer.error, "Not saved yet"));
      return;
    }
    say({ kind: "done", title: "Settings saved" });
    void w.refresh().catch(() => undefined); // the list reads itself again later
    freePage();
    if (router.canGoBack()) router.back();
    else router.dismissTo({ pathname: "/chat/[id]", params: { id: chat.id, company: room.company } });
  }

  async function archive() {
    const archived = !chat.archived;
    if (offline(archived ? "Chat not archived" : "Chat not opened")) return;
    const answer = await send("archive", () => room.patch({ archived }, chat.version));
    if (!answer) return;
    setAsking(false);
    if (!answer.ok) {
      if (isConflict(answer.error)) await readAgain();
      else say(failedMessage(answer.error, archived ? "Chat not archived" : "Chat not opened"));
      return;
    }
    say({ kind: "done", title: archived ? "Chat archived" : "Chat is open again" });
    void w.refresh().catch(() => undefined);
    if (await room.reload()) onAgain(false);
  }

  const askArchive = () => {
    if (dirty) say({ kind: "missing", title: "Save your changes first", detail: "Then you can archive the chat." });
    else setAsking(true);
  };
  const archiveQuestion = (
    <ConfirmSheet
      open={asking}
      title={chat.archived ? "Open this chat again?" : "Archive this chat?"}
      detail={
        chat.archived
          ? "Everybody in it can write again."
          : "Nobody can write in it any more. The messages stay, and you can open it again."
      }
      confirmLabel={chat.archived ? "Open again" : "Archive chat"}
      confirmIcon={chat.archived ? icons.undo : icons.history}
      danger={!chat.archived}
      busy={busy === "archive"}
      busyLabel={chat.archived ? "Opening…" : "Archiving…"}
      onConfirm={() => void archive()}
      onClose={() => setAsking(false)}
    />
  );

  if (chat.archived)
    return (
      <PageFrame {...page} subtitle={chat.title}>
        <View style={styles.all}>
          <Notice icon={icons.history} text="This chat is archived. Open it again to change its settings." />
          {mayName ? (
            <Button
              label="Open again"
              kind="primary"
              icon={icons.undo}
              testID="chat-archive"
              style={styles.left}
              onPress={() => setAsking(true)}
            />
          ) : null}
        </View>
        {archiveQuestion}
      </PageFrame>
    );

  return (
    <PageFrame
      {...page}
      subtitle={chat.title}
      testID="chat-settings"
      strip={
        <ActionStrip note={problem?.note ?? (dirty ? "Ready to save" : "Nothing changed yet")} noteIcon={icons.record}>
          <Button
            label="Save"
            kind="primary"
            icon={icons.check}
            busy={busy === "save"}
            busyLabel="Saving…"
            spokenLabel="Save chat settings"
            testID="chat-settings-save"
            onPress={() => void save()}
          />
        </ActionStrip>
      }
    >
      <View style={styles.all}>
        {changedByOthers ? (
          <Notice
            kind="red"
            text="Someone changed this chat at the same time. This is the new state. Make your change again, then save."
          />
        ) : null}
        {mayName ? (
          <Field
            label="Name"
            required
            maxLength={120}
            value={draft.title}
            onChangeText={(title) => set({ title })}
            error={tried && problem?.field === "title" ? problem.text : undefined}
            testID="chat-name"
          />
        ) : null}
        {mayDescribe ? (
          <>
            <Field
              label="Topic"
              help="One line under the name: what this chat is for."
              maxLength={250}
              value={draft.topic}
              onChangeText={(topic) => set({ topic })}
              testID="chat-topic"
            />
            <Field
              label="Description"
              multiline
              maxLength={1000}
              value={draft.description}
              onChangeText={(description) => set({ description })}
            />
            <Field
              label="Picture sign"
              help="One emoji. It stands before the name."
              maxLength={12}
              value={draft.icon}
              onChangeText={(icon) => set({ icon: icon.replace(/\s/g, "") })}
            />
          </>
        ) : null}
        {mayPlace ? (
          <PlaceFields
            spaces={spaces}
            categories={categories}
            spaceId={draft.spaceId}
            categoryId={draft.categoryId}
            onSpace={(spaceId) => set({ spaceId, categoryId: spaceId === chat.spaceId ? (chat.categoryId ?? "") : "" })}
            onCategory={(categoryId) => set({ categoryId })}
          />
        ) : null}
        {mayPost ? (
          <FieldFrame label="Who may write" loose>
            <Card flush>
              <View accessibilityRole="radiogroup" accessibilityLabel="Who may write">
                <RadioRow
                  label="Everyone"
                  detail="Every person in the channel"
                  selected={!draft.announcement}
                  onPress={() => set({ announcement: false })}
                />
                <RadioRow
                  label="Only owners and moderators"
                  detail="All others read and react"
                  selected={draft.announcement}
                  onPress={() => set({ announcement: true })}
                />
              </View>
            </Card>
          </FieldFrame>
        ) : null}
        {mayDescribe && channel ? (
          <ForumFields
            on={draft.forum}
            onChange={(forum) => set({ forum })}
            tags={draft.tags}
            onTags={(tags) => set({ tags })}
            error={problem?.field === "tags" ? problem.text : undefined}
          />
        ) : null}
        {owner ? (
          <Card flush>
            <OnOff
              inCard
              label="Messages may be forwarded"
              detail={
                draft.forwarding
                  ? "People can send messages of this chat to other chats, and you can export them"
                  : "Messages stay in this chat. Nobody can forward or export them"
              }
              value={draft.forwarding}
              onChange={(forwarding) => set({ forwarding })}
            />
          </Card>
        ) : null}
        {mayName ? (
          <Button
            label="Archive chat"
            kind="line"
            icon={icons.history}
            testID="chat-archive"
            style={styles.left}
            onPress={askArchive}
          />
        ) : null}
      </View>
      {archiveQuestion}
      {question}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  all: { paddingTop: space.lg, paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.fields },
  left: { alignSelf: "flex-start" },
});
