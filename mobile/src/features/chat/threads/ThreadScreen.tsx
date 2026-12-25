// No drawing: follows Conversation
import { useRef } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import type { ThreadView } from "../../../../../shared/communication/pagination";
import type { ThreadSummary } from "../../../../../shared/communication/threads";
import type { DraftScope } from "../../../conversationDrafts";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { Screen } from "../../../ui/Screen";
import { TextButton } from "../../../ui/TextButton";
import { space } from "../../../ui/theme";
import { useConnection } from "../../shell/useConnection";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { MessageBox, type MessageBoxProps } from "../composer/MessageBox";
import { dayKey, dayWords } from "../logic/chatTime";
import { MessageRow, type MessageTools } from "../MessageRow";
import { DayChip } from "../parts/DayChip";
import { useBackKey } from "../viewer/useBackKey";
import { ThreadStatus } from "./ThreadStatus";
import type { ThreadCommand } from "./useThreadList";

/** What a thread needs of the chat it belongs to. */
export type ThreadChat = Pick<MessageBoxProps, "members" | "canMentionAll" | "format" | "readOnly"> & {
  conversation: Conversation;
  scope: DraftScope; // of the chat, without a thread
  tools: MessageTools;
  onSend: MessageBoxProps["onSend"]; // sendReply of useSendMessage
  onShowInChat: (messageId: string) => void;
  error?: string; // what the last read or answer of the chat said
};

export type ThreadScreenProps = {
  chat: ThreadChat;
  thread: ThreadView<Message>;
  summary: ThreadSummary | null; // null while an older server says nothing about it
  onSummary: (summary: ThreadSummary) => void;
  command: ThreadCommand;
  olderBusy: boolean;
  onOlder: () => void;
  onBack: () => void; // the list, or the chat
  onLeave: () => void; // back to the chat itself
};

// M7-T16.2: one thread: its first message on top, then every answer
export function ThreadScreen({
  chat,
  thread,
  summary,
  onSummary,
  command,
  olderBusy,
  onOlder,
  onBack,
  onLeave,
}: ThreadScreenProps) {
  const { conversation, tools, scope, error } = chat;
  const { root, messages, hasOlder } = thread;
  const { strip } = useConnection();
  useBackKey(onBack);
  const forum = conversation.layout === "forum";
  const now = new Date();

  // A new answer comes into view. Older answers that are loaded above do not move the page
  const list = useRef<FlatList<Message>>(null);
  const atNewest = useRef("");
  const newest = messages.at(-1)?.id ?? root.id;
  const showNewest = () => {
    if (atNewest.current === newest) return;
    atNewest.current = newest;
    list.current?.scrollToEnd({ animated: false });
  };

  // The answers are drawn without the quote of the first message. The actions get the message as it is
  const whole = (message: Message) => messages.find(({ id }) => id === message.id) ?? message;
  const inThread: MessageTools = {
    ...tools,
    onOptions: (message) => tools.onOptions(whole(message)),
    onView: (message, mediaId) => tools.onView(whole(message), mediaId),
    onLink: (target) => {
      if (target.conversationId === conversation.id) onLeave();
      tools.onLink(target);
    },
  };

  return (
    <Screen
      title={forum ? "Topic" : "Thread"}
      topBar={{ onBack }}
      offlineAware={strip ? { ...strip, savedAt: null, chat: true } : false}
      scroll={false}
      strip={
        <MessageBox
          scope={{ ...scope, threadRootId: root.id }}
          to={forum ? "this topic" : "this thread"}
          readOnly={chat.readOnly}
          members={chat.members}
          names={tools.names}
          canMentionAll={chat.canMentionAll}
          format={chat.format}
          durable
          onSend={chat.onSend}
        />
      }
      testID="thread"
    >
      <FlatList
        ref={list}
        data={messages}
        keyExtractor={(message) => message.id}
        onContentSizeChange={showNewest}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <>
            {error ? (
              <View style={styles.notice}>
                <Notice kind="red" text={error} />
              </View>
            ) : null}
            <View style={styles.messages}>
              <DayChip label={dayWords(root.createdAt, now)} />
              <MessageRow message={root} follows={false} tools={inThread} />
            </View>
            <TextButton
              label="Show in the chat"
              onPress={() => {
                onLeave();
                chat.onShowInChat(root.id);
              }}
              style={styles.center}
              testID="thread-show-in-chat"
            />
            {summary ? (
              <ThreadStatus
                summary={summary}
                offeredTags={conversation.forumTags ?? []}
                command={command}
                onSummary={onSummary}
              />
            ) : null}
            {hasOlder ? (
              <TextButton
                label={olderBusy ? "Loading older answers…" : "Show older answers"}
                onPress={onOlder}
                small
                style={styles.center}
                testID="thread-older"
              />
            ) : null}
          </>
        }
        ListEmptyComponent={
          <View style={styles.notice}>
            <Notice
              icon={icons.message}
              text={chat.readOnly ? "No answers yet." : "No answers yet. Write the first one below."}
            />
          </View>
        }
        renderItem={({ item, index }) => {
          const before = messages[index - 1] ?? root;
          const newDay = dayKey(before.createdAt) !== dayKey(item.createdAt);
          return (
            <View style={styles.messages}>
              {newDay ? <DayChip label={dayWords(item.createdAt, now)} /> : null}
              <MessageRow
                message={{ ...item, replyToId: "" }}
                follows={!newDay && index > 0 && before.senderId === item.senderId}
                tools={inThread}
              />
            </View>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingVertical: space.md },
  messages: { paddingHorizontal: space.near },
  center: { alignSelf: "center" },
  notice: { padding: space.lg },
});
