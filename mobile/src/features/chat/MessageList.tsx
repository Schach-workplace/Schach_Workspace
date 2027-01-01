import type { ReactNode, RefObject } from "react";
import { FlatList, StyleSheet, Text, View, type FlatListProps } from "react-native";
import { CountBadge } from "../../ui/CountBadge";
import { icons } from "../../ui/icons";
import { TextButton } from "../../ui/TextButton";
import { IconButton } from "../../ui/TopBar";
import { border, color, floatingShadow, radius, size, space, text, tone } from "../../ui/theme";
import type { Message } from "../shell/workspaceTypes";
import { clockWords, dayKey, dayWords } from "./logic/chatTime";
import { MessageRow, type MessageTools } from "./MessageRow";
import { CallLine } from "./parts/CallLine";
import { isChatCall, type ChatCall, type ChatEntry } from "./parts/chatEntries";
import { DayChip } from "./parts/DayChip";
import { OverMessage, useOverMessage } from "./parts/OverMessage";

export type MessageListProps = {
  listRef: RefObject<FlatList<ChatEntry> | null>;
  entries: ChatEntry[]; // newest first
  tools: MessageTools;
  canWrite: boolean;
  fromJoining: boolean; // this person sees messages only from the day they joined
  hasMore: boolean;
  olderBusy: boolean;
  onOlder: () => void;
  newCount: number; // arrived while the person reads older messages
  onNewest: () => void;
  marked: string; // the message a link or a quote went to
  scrolling: Pick<
    FlatListProps<ChatEntry>,
    "onViewableItemsChanged" | "onLayout" | "onContentSizeChange" | "onScrollBeginDrag" | "onScroll" | "onEndReached" | "onScrollToIndexFailed"
  >;
  call: {
    onCall?: (call: ChatCall) => void; // left out while no call can start
    onOpen: (call: ChatCall) => void;
    onRecap: (call: ChatCall) => void;
  };
  after?: ReactNode; // after the newest message: what waits, who types
  over?: { message: Message; children: ReactNode }; // floats over this message: the quick reactions
  waits?: boolean; // my first message waits: the chat does not say "No messages yet" above it
};

const senderOf = (entry: ChatEntry) => (isChatCall(entry) ? entry.createdBy : entry.senderId);

// The messages and calls of a chat. The list stands upside down, so the newest is at the bottom and older
// ones load above without a jump
export function MessageList({
  listRef,
  entries,
  tools,
  canWrite,
  fromJoining,
  hasMore,
  olderBusy,
  onOlder,
  newCount,
  onNewest,
  marked,
  scrolling,
  call,
  after,
  over,
  waits,
}: MessageListProps) {
  const float = useOverMessage(over?.message.id ?? "");
  const shown: MessageTools = over ? { ...tools, chosenRow: float.row } : tools;
  const filled = entries.length > 0;
  const now = new Date();
  const start = (
    <>
      {hasMore ? (
        <TextButton
          label={olderBusy ? "Loading older messages…" : "Show older messages"}
          onPress={onOlder}
          small
          style={styles.older}
          testID="chat-older"
        />
      ) : fromJoining ? (
        <Text style={styles.first}>You see messages from the day you joined.</Text>
      ) : null}
    </>
  );
  return (
    <View style={styles.fill}>
      <FlatList<ChatEntry>
        ref={listRef}
        data={entries}
        inverted={filled}
        keyExtractor={(entry) => entry.id}
        testID="chat-messages"
        style={styles.fill}
        contentContainerStyle={[styles.content, !filled && styles.empty, !filled && waits && styles.waits]}
        maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 70 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
        onEndReachedThreshold={1} // older messages come one screen before the end
        scrollEventThrottle={16}
        {...scrolling}
        onLayout={(event) => {
          scrolling.onLayout?.(event);
          float.look();
        }}
        onContentSizeChange={(width, height) => {
          scrolling.onContentSizeChange?.(width, height);
          float.look();
        }}
        onScrollBeginDrag={(event) => {
          scrolling.onScrollBeginDrag?.(event);
          float.hide();
        }}
        onScrollEndDrag={float.look}
        onMomentumScrollBegin={float.hide}
        onMomentumScrollEnd={float.look}
        ListHeaderComponent={filled ? <>{after}</> : undefined}
        ListFooterComponent={filled ? start : <>{after}</>}
        ListEmptyComponent={
          <View style={styles.hello}>
            {start}
            {waits ? null : (
              <>
                <Text accessibilityRole="header" style={styles.helloTitle}>
                  No messages yet
                </Text>
                <Text style={styles.helloText}>
                  {canWrite ? "Say hello. Your first message starts the chat." : "New messages will show here."}
                </Text>
              </>
            )}
          </View>
        }
        renderItem={({ item, index }) => {
          const before = entries[index + 1];
          const newDay = !before || dayKey(before.createdAt) !== dayKey(item.createdAt);
          const follows = !newDay && senderOf(before) === senderOf(item);          return (
            <View style={item.id === marked && styles.marked} testID={item.id === marked ? "chat-marked" : undefined}>
              {newDay ? <DayChip label={dayWords(item.createdAt, now)} /> : null}
              {isChatCall(item) ? (
                <CallLine
                  call={item}
                  user={tools.me}
                  name={tools.names[item.createdBy] ?? "Company member"}
                  time={clockWords(item.createdAt)}
                  showName={!tools.direct && !follows}
                  follows={follows}
                  onCall={call.onCall && (() => call.onCall?.(item))}
                  onOpen={() => call.onOpen(item)}
                  onRecap={item.hasTranscript ? () => call.onRecap(item) : undefined}
                  testID="chat-call"
                />
              ) : (
                <MessageRow message={item} follows={follows} tools={shown} />
              )}
            </View>
          );
        }}
      />
      <OverMessage layer={float.layer} place={float.place} own={over?.message.senderId === tools.me}>
        {over?.children}
      </OverMessage>
      {newCount > 0 ? (
        <View style={styles.newest}>
          <IconButton
            icon={icons.expand}
            tint={color.ink}
            label={`${newCount} new ${newCount === 1 ? "message" : "messages"}. Go to the newest`}
            onPress={onNewest}
            testID="chat-newest"
          />
          <View pointerEvents="none" aria-hidden style={styles.number}>
            <CountBadge count={newCount} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingVertical: space.md, paddingHorizontal: space.near },
  empty: { flexGrow: 1, justifyContent: "center" },
  waits: { justifyContent: "flex-end" },
  older: { alignSelf: "center" },
  first: { ...text.meta, color: color.sub, textAlign: "center", padding: space.md },
  hello: { alignItems: "center", gap: space.snug, padding: space.xl },
  helloTitle: { ...text.section, color: color.ink, textAlign: "center" },
  helloText: { ...text.body, color: color.sub, textAlign: "center" },
  marked: { borderRadius: radius.card, backgroundColor: tone.blue[1] },  newest: {
    position: "absolute",
    right: space.md,
    bottom: space.md,
    width: size.floating,
    height: size.floating,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: border.line,
    borderColor: color.line,
    borderRadius: radius.pill,
    backgroundColor: color.card,
    ...floatingShadow,
  },
  number: { position: "absolute", top: -space.sm, right: -space.xs },
});
