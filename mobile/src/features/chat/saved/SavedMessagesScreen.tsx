// No drawing: follows Chats
import { useState, type ReactNode } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { conversationDisplayName } from "../../../../../shared/communication/identity";
import { Avatar } from "../../../ui/Avatar";
import { Button } from "../../../ui/Button";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { Loading } from "../../../ui/Loading";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Meta } from "../../../ui/Meta";
import { Screen } from "../../../ui/Screen";
import { ScreenState } from "../../../ui/ScreenState";
import { Sheet } from "../../../ui/Sheet";
import { avatar, color, space } from "../../../ui/theme";
import { IconButton } from "../../../ui/TopBar";
import { splitSentence } from "../../shell/messages";
import { NeedsInternet } from "../../shell/NeedsInternet";
import { isOffline } from "../../shell/PageFrame";
import { useConnection } from "../../shell/useConnection";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Message } from "../../shell/workspaceTypes";
import { phoneZone, whenWords } from "../later/times";
import { shortWords } from "../MessageRow";
import { momentWords } from "../threads/threadWords";
import { useBackKey } from "../viewer/useBackKey";
import { RemindSheet } from "./RemindSheet";
import { pinMessage, pinsPath, saveMessage, savedPath, unsaveMessage, useMessageList } from "./useMessageList";

export type SavedKind = "saved" | "pinned" | "mentions";
/** Inside of a chat the page has two more lists. */
export type SavedInChat = {
  conversation: string;
  names: Record<string, string>;
  messages: readonly Message[]; // the loaded ones, the oldest first
  hasMore: boolean;
  olderBusy: boolean;
  onOlder: () => void;
  canPin: boolean; // owners and moderators
};
export type SavedMessagesScreenProps = {
  chat?: SavedInChat;
  start?: SavedKind;
  onBack: () => void;
  onOpen: (conversationId: string, messageId: string) => void;
};

/** The loaded messages that name this person, the newest first. */
export const mentionsOf = (messages: readonly Message[], me: string) =>
  messages.filter((one) => !one.removed && (one.mentionAll || one.mentionIds?.includes(me))).reverse();

// M7-T18.1: saved messages with their reminders, pinned messages, and messages that name this person
export function SavedMessagesScreen({ chat, start = "saved", onBack, onOpen }: SavedMessagesScreenProps) {
  const w = useWorkspace();
  const say = useMessage();
  const { strip } = useConnection();
  useBackKey(onBack);
  const me = w.session?.user.id ?? "";
  const [kind, setKind] = useState<SavedKind>(chat ? start : "saved");
  const [chosen, setChosen] = useState<Message | null>(null);
  const [reminding, setReminding] = useState(false);
  const [busy, setBusy] = useState(false);
  const saved = useMessageList(kind === "saved" ? savedPath(w.company) : "", w.foreground);
  const pins = useMessageList(chat && kind === "pinned" ? pinsPath(w.company, chat.conversation) : "", w.foreground);
  const list = kind === "pinned" ? pins : saved;
  const rows = chat && kind === "mentions" ? mentionsOf(chat.messages, me) : list.messages;
  const reminders = kind === "saved" ? saved.reminders : {};

  const people = w.work?.people ?? [];
  const names = { ...Object.fromEntries(people.map(({ id, name }) => [id, name])), ...chat?.names };
  const nameOf = (one: Message) =>
    one.senderId === me ? "You" : (one.external?.name ?? names[one.senderId] ?? "Company member");
  const roomOf = (one: Message) => {
    const room = w.conversations.find(({ id }) => id === one.conversationId);
    return room ? conversationDisplayName(room, people) : "";
  };
  const now = new Date();

  async function change(work: () => Promise<unknown>, title: string) {
    setBusy(true);
    try {
      await work();
      setChosen(null);
      say({ kind: "done", title });
      await list.reload();
    } catch (e) {
      setChosen(null);
      say({
        kind: "failed",
        ...splitSentence((e as Error).message),
        action: { label: "Try again", onPress: () => void change(work, title) },
      });
    } finally {
      setBusy(false);
    }
  }

  const empty = (): ReactNode => {
    if (kind === "mentions")
      return (
        <ScreenState
          icon={icons.mention}
          title="Nobody named you here"
          detail={chat?.hasMore ? "Only the newest messages were looked at." : "A message that names you with @ stands here."}
          action={chat?.hasMore ? { label: chat.olderBusy ? "Loading…" : "Look at older messages", onPress: chat.onOlder } : undefined}
        />
      );
    if (!list.loaded && !list.error) return <Loading label={kind === "pinned" ? "Reading the pinned messages" : "Reading your messages"} />;
    if (list.error && isOffline(strip))
      return <NeedsInternet title="These messages need internet" onRetry={() => void list.reload()} />;
    if (list.error)
      return (
        <ScreenState
          icon={icons.failed}
          title="The messages did not open"
          detail={list.error}
          action={{ label: "Try again", icon: icons.retry, onPress: () => void list.reload() }}
        />
      );
    if (kind === "pinned")
      return (
        <ScreenState
          icon={icons.priority}
          title="No pinned messages"
          detail={
            chat?.canPin
              ? "Hold an important message in the chat and choose Pin. Then everybody finds it here."
              : "The owner of the chat can pin an important message. Then you find it here."
          }
        />
      );
    return (
      <ScreenState
        icon={icons.save}
        title="No saved messages"
        detail="Hold a message in a chat and choose Save. Only you see what you save."
      />
    );
  };

  return (
    <Screen
      title={chat ? "Saved and pinned" : "Saved messages"}
      topBar={{ onBack }}
      offlineAware={strip ? { ...strip, savedAt: null } : false}
      scroll={false}
      testID="saved-messages"
    >
      <FlatList
        data={rows}
        keyExtractor={(one) => one.id}
        initialNumToRender={12}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          chat ? (
            <View style={styles.choice}>
              <ChoiceSwitch
                label="Which messages"
                options={[
                  { value: "saved", label: "Saved" },
                  { value: "pinned", label: "Pinned" },
                  { value: "mentions", label: "Mentions of me" },
                ]}
                value={kind}
                onChange={setKind}
              />
            </View>
          ) : undefined
        }
        ListEmptyComponent={<>{empty()}</>}
        ListFooterComponent={
          chat?.hasMore && kind === "mentions" && rows.length ? (
            <View style={styles.choice}>
              <Button
                kind="line"
                label="Look at older messages"
                busy={chat.olderBusy}
                busyLabel="Loading…"
                onPress={chat.onOlder}
              />
            </View>
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const words = shortWords(item, names, 160);
          const name = nameOf(item);
          const room = kind === "saved" ? roomOf(item) : "";
          const at = momentWords(item.createdAt, now);
          const from = room && room !== name ? `${name}, ${room}` : name;
          const reminder = reminders[item.id];
          const remind = reminder
            ? Date.parse(reminder) > now.getTime()
              ? `Reminder ${whenWords(reminder, phoneZone(), now)}`
              : "Reminder is over"
            : "";
          const changes = kind === "saved" || (kind === "pinned" && !!chat?.canPin);
          return (
            <ListRow
              first={index === 0}
              title={words}
              lead={<Avatar person={{ id: item.senderId, name }} size={avatar.row} decorative />}
              second={
                <>
                  <Meta icon={icons.person}>{from}</Meta>
                  <Meta icon={icons.time}>{at}</Meta>
                  {remind ? <Meta icon={icons.remindMe}>{remind}</Meta> : null}
                </>
              }
              end={
                changes ? (
                  <IconButton
                    icon={icons.moreActions}
                    label={`Change: ${words}`}
                    tint={color.ink}
                    onPress={() => setChosen(item)}
                    testID="saved-more"
                  />
                ) : undefined
              }
              spokenLabel={[words, `from ${from}`, at, remind].filter(Boolean).join(", ")}
              onPress={() => onOpen(item.conversationId, item.id)}
              testID="saved-message"
            />
          );
        }}
      />

      <Sheet open={!!chosen} title={kind === "pinned" ? "Pinned message" : "Saved message"} onClose={() => setChosen(null)} busy={busy}>
        {chosen && kind === "pinned" ? (
          <MenuRow
            icon={icons.remove}
            label="Take the pin away"
            detail="For everybody in this chat"
            onPress={() => void change(() => pinMessage(w.company, chosen, false), "The pin is away")}
            testID="saved-unpin"
          />
        ) : chosen ? (
          <>
            <MenuRow
              icon={icons.remindMe}
              label={reminders[chosen.id] ? "Change the reminder" : "Remind me"}
              onPress={() => setReminding(true)}
              testID="saved-remind"
            />
            {reminders[chosen.id] ? (
              <MenuRow
                icon={icons.pauseAlerts}
                label="Take the reminder away"
                detail="The message stays saved"
                onPress={() => void change(() => saveMessage(w.company, chosen), "The reminder is away")}
                testID="saved-no-reminder"
              />
            ) : null}
            <MenuRow
              icon={icons.remove}
              label="Take away from saved"
              detail="The message stays in the chat"
              onPress={() => void change(() => unsaveMessage(w.company, chosen), "Not saved any more")}
              testID="saved-remove"
            />
            {/* Inside of the sheet: iOS opens a second window only from the first one */}
            {reminding ? (
              <RemindSheet
                onRemind={async (at) => {
                  await saveMessage(w.company, chosen, at);
                  await saved.reload();
                  setChosen(null);
                }}
                onClose={() => setReminding(false)}
              />
            ) : null}
          </>
        ) : null}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1, paddingBottom: space.block },
  choice: { padding: space.lg },
});
