import { useSyncExternalStore } from "react";
import { StyleSheet, Text, View } from "react-native";
import { readDraft, subscribeDraft, type DraftScope } from "../../../conversationDrafts";
import { ListRow } from "../../../ui/ListRow";
import { color, font, radius, space, text } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import { ChatMark } from "./ChatMark";
import type { ChatRowInfo } from "./chatRows";

export type ChatRowProps = {
  chat: ChatRowInfo;
  scope?: Omit<DraftScope, "conversationId">; // whose unsent text stands in the row
  onPress: () => void;
  first?: boolean;
  testID?: string;
};

// One chat in the list: picture, name, last message or unsent text, its time, and how many messages are new.
export function ChatRow({ chat, scope, onPress, first, testID = "chat-row" }: ChatRowProps) {
  const { id, name, picture, time, unread } = chat;
  const { large } = useTextSize();
  const draft = useSyncExternalStore(subscribeDraft, () =>
    scope ? readDraft({ ...scope, conversationId: id }).body.trim() : "",
  );
  const words = draft ? `Draft: ${draft.replace(/\s+/g, " ")}` : chat.words;
  const count = unread ? `${unread > 99 ? "99+" : unread} new` : "";
  const when =
    time || count ? (
      <View style={large ? styles.under : styles.trail}>
        {time ? <Text style={styles.time}>{time}</Text> : null}
        {count ? (
          <View testID="chat-new" style={styles.pill}>
            <Text style={styles.count}>{count}</Text>
          </View>
        ) : null}
      </View>
    ) : undefined;
  const last = (
    <Text numberOfLines={large ? 2 : 1} style={[styles.words, !!count && styles.fresh]}>
      {words}
    </Text>
  );
  return (
    <ListRow
      title={name}
      lead={
        <View style={styles.lead}>
          <ChatMark picture={picture} name={name} />
        </View>
      }
      second={
        large && when ? (
          <View style={styles.wide}>
            {last}
            {when}
          </View>
        ) : (
          last
        )
      }
      trail={large && when ? <View /> : when} // without it the row draws an arrow, which chats do not have
      spokenLabel={[name, count && `${count} ${unread === 1 ? "message" : "messages"}`, time, words].filter(Boolean).join(", ")}
      onPress={onPress}
      first={first}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  lead: { paddingVertical: space.xxs }, // the row is 76 high in the design, a little more than other rows
  words: { ...text.note, color: color.sub, flexShrink: 1 },
  fresh: { ...text.label, color: color.ink },
  trail: { alignItems: "flex-end", gap: space.xs },
  // Large text: beside the words the time would leave no room for them
  wide: { flex: 1, minWidth: 0 },
  under: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.near },
  time: { ...text.meta, color: color.sub },
  pill: {
    backgroundColor: color.ink,
    borderRadius: radius.pill,
    paddingHorizontal: space.near,
    paddingVertical: space.xxs,
  },
  count: { ...text.metaStrong, fontFamily: font.heavy, color: color.white },
});
