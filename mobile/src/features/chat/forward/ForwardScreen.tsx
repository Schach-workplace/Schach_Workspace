import { useLayoutEffect, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { conversationDisplayName } from "../../../../../shared/communication/identity";
import { EXTERNAL_FORWARD_CONFIRM, forwardDestinations } from "../../../../../shared/communication/scheduling";
import { useKeyboardOpen } from "../../../ui/ActionStrip";
import { Button } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { ListRow } from "../../../ui/ListRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { Screen } from "../../../ui/Screen";
import { ScreenState } from "../../../ui/ScreenState";
import { SearchField } from "../../../ui/SearchField";
import { color, radius, size, space, stroke, text } from "../../../ui/theme";
import { Tick } from "../../../ui/Tick";
import { useWorkspace } from "../../shell/WorkspaceProvider";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { ChatMark } from "../list/ChatMark";
import { chatPicture, chatsByName } from "../list/chatRows";
import { useBackKey } from "../viewer/useBackKey";
import { filesWords, forwarded, forwardFailed, refusedForward } from "./forwardWords";
import { useForward, type ForwardChat } from "./useForward";

export type ForwardScreenProps = {
  conversation: string; // where the messages are now
  messages: readonly Message[]; // oldest first
  words: string; // the messages in one line
  onBack: () => void;
  onSent: () => void;
};

const OUTSIDE = "People outside the company can read this";

// Over the conversation: choose one or more chats, then send (screens/ChatForward.html)
export function ForwardScreen({ conversation, messages, words, onBack, onSent }: ForwardScreenProps) {
  const w = useWorkspace();
  const say = useMessage();
  useBackKey(onBack);
  const { bottom } = useSafeAreaInsets();
  const keyboardOpen = useKeyboardOpen();
  const forward = useForward({ company: w.company, conversation, messages });
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<ForwardChat[]>([]);
  const [agreed, setAgreed] = useState(false);

  const people = w.work?.people ?? [];
  const Check = icons.check;
  // A viewer of the company can write nowhere
  const rooms = w.work?.me.role === "viewer" ? [] : forwardDestinations(w.conversations, conversation);
  const shown = search.trim() ? chatsByName(rooms, search, people) : rooms;
  const outside = chosen.some(forward.isOutside);
  const leftOut = forward.leftOut(chosen);
  const drop = (id: string) => setChosen((now) => now.filter((one) => one.id !== id));

  async function toggle(room: Conversation) {
    if (forward.sending) return;
    if (chosen.some(({ id }) => id === room.id)) {
      drop(room.id);
      return;
    }
    const chat = { id: room.id, name: conversationDisplayName(room, people), outside: !!room.externalShared };
    setChosen((now) => [...now, chat]);
    if (chat.outside) setAgreed(false);
    try {
      const { refusal, outside: found } = await forward.check(chat);
      if (refusal) {
        drop(chat.id);
        say(refusedForward(refusal, chat.name));
      } else if (found && !chat.outside) setAgreed(false);
    } catch {
      // Send asks once more and tells it
    }
  }

  async function send() {
    if (!chosen.length) return say({ kind: "missing", title: "Choose a chat first" });
    const result = await forward.send(chosen, agreed);
    if (!result) return;
    if (result.kind === "sent") {
      say(forwarded(result.chats.map(({ name }) => name), result.leftOut));
      onSent();
    } else if (result.kind === "tick") {
      setAgreed(false);
      say({ kind: "missing", title: "Your tick is missing", detail: OUTSIDE });
    } else if (result.kind === "filesOnly") {
      say({ kind: "missing", title: "Files cannot be forwarded yet" });
    } else if (result.kind === "refused") {
      drop(result.chat.id);
      say(refusedForward(result.refusal, result.chat.name));
    } else {
      say(forwardFailed(result.chats.map(({ name }) => name), result.error, () => void again.current()));
    }
  }
  // The card of a failure stays while other chats are chosen. Its button sends what is chosen then
  const again = useRef(send);
  useLayoutEffect(() => {
    again.current = send;
  });

  return (
    <View accessibilityViewIsModal style={styles.over}>
      <Screen
        testID="forward-page"
        title="Forward to"
        topBar={{ subtitle: words, onBack, backLabel: "Back to the chat" }}
        scroll={false}
        strip={
          <View>
            {leftOut ? (
              <View style={styles.above}>
                <Notice text={filesWords(leftOut, "will not be forwarded")} />
              </View>
            ) : null}
            {outside ? <Tick label={EXTERNAL_FORWARD_CONFIRM} on={agreed} onChange={setAgreed} /> : null}
            <View style={[styles.bar, { paddingBottom: keyboardOpen ? space.md : Math.max(bottom, BAR_END) }]}>
              <Text style={styles.count} accessibilityLiveRegion="polite">
                {chosen.length
                  ? `${chosen.length} ${chosen.length === 1 ? "chat" : "chats"} chosen${outside && !agreed ? ", tick is missing" : ""}`
                  : "No chat chosen"}
              </Text>
              <Button
                kind="primary"
                label="Send"
                icon={icons.send}
                busy={forward.sending}
                busyLabel="Sending…"
                onPress={() => void send()}
                testID="forward-send"
              />
            </View>
          </View>
        }
      >
        <FlatList
          testID="forward-chats"
          data={shown}
          keyExtractor={({ id }) => id}
          initialNumToRender={12}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          extraData={chosen}
          contentContainerStyle={styles.list}
          onEndReached={() => {
            if (w.listMore) w.loadMoreConversations();
          }}
          ListHeaderComponent={
            <View style={styles.search}>
              <SearchField label="Find a chat" value={search} onChange={setSearch} />
            </View>
          }
          ListEmptyComponent={
            search.trim() ? (
              <ScreenState icon={icons.search} title="No chat with this name" detail="Try another word." />
            ) : (
              <ScreenState icon={icons.chat} title="No other chat" detail="You can forward only into chats where you may write." />
            )
          }
          renderItem={({ item, index }) => {
            const name = conversationDisplayName(item, people) || "Chat";
            const on = chosen.some(({ id }) => id === item.id);
            const open = forward.isOutside({ id: item.id, name, outside: !!item.externalShared });
            return (
              <ListRow
                first={index === 0}
                title={name}
                second={open ? OUTSIDE : undefined}
                lead={<ChatMark picture={chatPicture(item)} name={name} />}
                trail={
                  <View style={[styles.circle, on && styles.chosen]}>
                    {on ? <Check size={size.tickMark} color={color.white} strokeWidth={stroke.tick} /> : null}
                  </View>
                }
                spokenLabel={[name, open && OUTSIDE, on && "chosen"].filter(Boolean).join(", ")}
                onPress={() => void toggle(item)}
                testID="forward-chat"
              />
            );
          }}
        />
      </Screen>
    </View>
  );
}

const CIRCLE = 32; // the round tick of a chosen chat in the design
const BAR_END = space.xl + space.xs; // 24 in the design

const styles = StyleSheet.create({
  over: { ...StyleSheet.absoluteFill },
  list: { flexGrow: 1 },
  search: { padding: space.lg },
  above: { paddingHorizontal: space.md, paddingBottom: space.sm, backgroundColor: color.page },
  bar: {
    flexDirection: "row",
    flexWrap: "wrap", // large text moves the button under the words
    alignItems: "center",
    gap: space.md,
    paddingTop: space.md,
    paddingHorizontal: space.lg,
    backgroundColor: color.bar,
  },
  count: { ...text.rowTitle, flexGrow: 1, flexShrink: 1, flexBasis: 90, color: color.onBar },
  // Empty it keeps the place of the tick, so that names do not move
  circle: { width: CIRCLE, height: CIRCLE, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  chosen: { backgroundColor: color.ink },
});
