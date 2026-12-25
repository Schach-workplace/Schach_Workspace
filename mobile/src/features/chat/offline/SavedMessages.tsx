import type { ReactNode } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { messageMentionTargets, messagePreview } from "../../../../../shared/communication/richText";
import { client } from "../../../client";
import { icons } from "../../../ui/icons";
import { Notice } from "../../../ui/Notice";
import { color, space, text } from "../../../ui/theme";
import type { SavedCopy, SavedMessage } from "../../shell/savedData";
import { clockWords, dayKey, dayWords } from "../logic/chatTime";
import { Bubble, SignLine } from "../parts/Bubble";
import { DayChip } from "../parts/DayChip";
import { MessageText } from "../parts/MessageText";

export type SavedMessagesProps = {
  copy: SavedCopy<"chat"> | null; // null: nothing of this chat is kept, only my own messages wait
  me: string;
  direct: boolean; // a chat between two people
  names: Record<string, string>;
  after?: ReactNode; // my messages that still wait
  offline: boolean; // false: the server is just checking the access
};

const NOTHING = () => {};

// The kept messages of a chat, only for reading. No photo, no file and no button that needs the server
export function SavedMessages({ copy, me, direct, names, after, offline }: SavedMessagesProps) {
  const rows = [...(copy?.data.rows ?? [])].reverse(); // newest first, because the list stands upside down
  const now = new Date();
  const nameOf = (one: SavedMessage) => one.senderName ?? names[one.senderId] ?? "Company member";
  return (
    <View style={styles.fill} testID="chat-saved">
      {offline ? (
        <View style={styles.above}>
          <Notice text="You can read here. To write, you need internet." />
        </View>
      ) : null}
      <FlatList<SavedMessage>
        data={rows}
        inverted
        keyExtractor={({ id }) => id}
        style={styles.fill}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={<>{after}</>}
        ListFooterComponent={!copy || copy.cut ? <Text style={styles.first}>Older messages need internet.</Text> : undefined}
        renderItem={({ item, index }) => {
          const before = rows[index + 1];
          const newDay = !before || dayKey(before.createdAt) !== dayKey(item.createdAt);
          const follows = !newDay && before.senderId === item.senderId;
          const own = item.senderId === me;
          const invitation = item.format === "meeting-invitation";
          const body = item.removed || invitation ? "" : item.body;
          const mentions = messageMentionTargets(item, names);
          const words = item.removed
            ? "Message removed"
            : invitation
              ? "Meeting invitation"
              : messagePreview(body, { format: item.format, mentions }, 1000) || "Photo or file";
          return (
            <View>
              {newDay ? <DayChip label={dayWords(item.createdAt, now)} /> : null}
              <Bubble
                name={nameOf(item)}
                own={own}
                showName={!direct && !follows}
                follows={follows}
                time={clockWords(item.createdAt)}
                edited={(item.revision ?? 1) > 1}
                removed={item.removed}
                words={words}
                testID={`chat-saved-${item.id}`}
              >
                {item.removed ? undefined : (
                  <>
                    {body ? (
                      <MessageText
                        body={body}
                        format={item.format}
                        mentions={mentions}
                        own={own}
                        server={client.endpoint}
                        onMessageLink={NOTHING}
                        onLinkFailed={NOTHING}
                      />
                    ) : null}
                    {item.filesLeftOut || invitation ? (
                      <SignLine icon={invitation ? icons.meetings : icons.attach} own={own}>
                        {invitation ? "Meeting invitation. It needs internet." : "Photos and files need internet."}
                      </SignLine>
                    ) : null}
                  </>
                )}
              </Bubble>
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  above: { paddingTop: space.md, paddingHorizontal: space.near },
  content: { paddingVertical: space.md, paddingHorizontal: space.near },
  first: { ...text.meta, color: color.sub, textAlign: "center", padding: space.md },
});
