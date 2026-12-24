// No drawing: follows Requests
// M11-T26.2: "From chat" in Team requests: requests that somebody made out of a chat message (D-REQ-02).
import type { ReactElement } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Loading } from "../../ui/Loading";
import { Notice } from "../../ui/Notice";
import { ScreenState } from "../../ui/ScreenState";
import { TextButton } from "../../ui/TextButton";
import { color, size, space, text } from "../../ui/theme";
import { instantDay } from "../tasks/taskDetailWords";
import { ChatRequestStatus, chatStatusWord } from "./ChatRequestStatus";
import { oldestOpenText, type ChatRequest, type useChatRequests } from "./useChatRequests";

export type ChatRequestsListProps = {
  chat: ReturnType<typeof useChatRequests>;
  header?: ReactElement; // the choice between the lists
  room: number; // under the last row, for the floating button
  zone: string;
  now: Date;
  nameOf: (personId: string) => string | undefined;
  onOpen: (id: string) => void;
};

const keyOf = ({ id }: ChatRequest) => id;

export function ChatRequestsList({ chat, header, room, zone, now, nameOf, onOpen }: ChatRequestsListProps) {
  const { status, rows, limit, hasOlder, readingOlder } = chat;
  // With older pages on the server nobody knows here which one is the oldest
  const oldest = hasOlder ? "" : oldestOpenText(rows, zone, now);

  function empty() {
    if (status === "loading") return <Loading label="Loading requests from chat" />;
    if (status === "refused")
      return (
        <ScreenState
          icon={icons.notAllowed}
          title="You cannot open requests from chat"
          detail="Your access may have changed. Ask the person who manages the company."
        />
      );
    if (status === "failed")
      return (
        <ScreenState
          icon={icons.failed}
          title="We could not load the requests"
          detail="Check your internet, then try again."
          action={{ label: "Try again", icon: icons.retry, onPress: chat.reload }}
        />
      );
    return (
      <ScreenState
        icon={icons.requests}
        title="No requests from chat"
        detail="Somebody can make a request out of a chat message. It stands here then."
      />
    );
  }

  return (
    <FlatList
      testID="chat-requests-list"
      data={rows}
      keyExtractor={keyOf}
      initialNumToRender={12}
      // After a failure only the button asks again
      onEndReached={hasOlder && readingOlder === "no" ? chat.readOlder : undefined}
      onEndReachedThreshold={1}
      renderItem={({ item, index }) => {
        const asker = nameOf(item.createdBy);
        const from = [asker && `From ${asker}`, instantDay(item.createdAt, zone, now)].filter(Boolean).join(", ");
        return (
          <ListRow
            testID="chat-request-row"
            title={item.title}
            first={index === 0}
            lead={<IconBox icon={icons.message} of="blue" box={size.fileBox} />}
            second={
              <View style={styles.words}>
                {from ? <Text style={styles.line}>{from}</Text> : null}
                <ChatRequestStatus state={item.state} />
              </View>
            }
            spokenLabel={[item.title, from, chatStatusWord(item.state)].filter(Boolean).join(", ")}
            onPress={() => onOpen(item.id)}
          />
        );
      }}
      contentContainerStyle={[styles.list, { paddingBottom: room }]}
      refreshControl={
        <RefreshControl refreshing={false} onRefresh={chat.reload} tintColor={color.sub} colors={[color.ink]} />
      }
      ListHeaderComponent={
        <View>
          {header}
          {oldest || limit ? (
            <View style={styles.about}>
              {oldest ? <Text style={styles.line}>{oldest}</Text> : null}
              {limit ? <Text style={styles.line}>{limit}</Text> : null}
            </View>
          ) : null}
        </View>
      }
      ListEmptyComponent={empty()}
      ListFooterComponent={
        hasOlder ? (
          <View style={styles.older}>
            {readingOlder === "yes" ? (
              <Loading label="Loading older requests" />
            ) : readingOlder === "failed" ? (
              <Notice
                kind="red"
                text="The older requests did not load."
                action={{ label: "Try again", spokenLabel: "Try again, older requests", onPress: chat.readOlder }}
              />
            ) : (
              <TextButton label="Show older requests" testID="chat-requests-older" onPress={chat.readOlder} />
            )}
          </View>
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1 }, // an empty state can stand in the middle
  words: { width: "100%", gap: space.xxs },
  line: { ...text.note, color: color.sub },
  about: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.xxs },
  older: { paddingHorizontal: space.lg, paddingVertical: space.md },
});
