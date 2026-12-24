import { useSyncExternalStore } from "react";
import { StyleSheet, Text, View } from "react-native";
import { readDraft, subscribeDraft, type DraftScope } from "../../../conversationDrafts";
import { ListRow } from "../../../ui/ListRow";
import { color, radius, space, text } from "../../../ui/theme";
import { ChatMark } from "./ChatMark";
import type { ChatRowInfo } from "./chatRows";

export type ChatRowProps = {
  chat: ChatRowInfo;
  scope?: Omit<DraftScope, "conversationId">; // whose unsent text stands in the row
  time?: string; // of the last message. The server does not send it yet (BE-CHAT-01)
  onPress: () => void;
  first?: boolean;
  testID?: string;
};

// One chat in the list: picture, name, last message or unsent text, and how many messages are new.
export function ChatRow({ chat, scope, time, onPress, first, testID = "chat-row" }: ChatRowProps) {
  const { id, name, picture, unread } = chat;
  const draft = useSyncExternalStore(subscribeDraft, () =>
    scope ? readDraft({ ...scope, conversationId: id }).body.trim() : "",
  );
  const words = draft ? `Draft: ${draft.replace(/\s+/g, " ")}` : chat.words;
  const count = unread ? `${unread > 99 ? "99+" : unread} new` : "";
  return (
    <ListRow
      title={name}
      lead={<ChatMark picture={picture} name={name} />}
      second={
        <Text numberOfLines={1} style={[styles.words, !!count && styles.fresh]}>
          {words}
        </Text>
      }
      trail={
        time || count ? (
          <View style={styles.trail}>
            {time ? <Text style={styles.time}>{time}</Text> : null}
            {count ? (
              <View testID="chat-new" style={styles.pill}>
                <Text style={styles.count}>{count}</Text>
              </View>
            ) : null}
          </View>
        ) : undefined
      }
      spokenLabel={[name, count && `${count} ${unread === 1 ? "message" : "messages"}`, time, words].filter(Boolean).join(", ")}
      onPress={onPress}
      first={first}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  words: { ...text.note, color: color.sub, flexShrink: 1 },
  fresh: { ...text.noteStrong, color: color.ink },
  trail: { alignItems: "flex-end", gap: space.xs },
  time: { ...text.meta, color: color.sub },
  pill: {
    backgroundColor: color.ink,
    borderRadius: radius.pill,
    paddingHorizontal: space.near,
    paddingVertical: space.xxs,
  },
  count: { ...text.metaStrong, color: color.white },
});
