// No drawing: follows the sheets of ChatRoom
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { noticeText, offlineStore } from "../../../../shared/communication/offline";
import { ConfirmSheet } from "../../ui/ConfirmSheet";
import { IconBox } from "../../ui/IconBox";
import { icons } from "../../ui/icons";
import { ListRow } from "../../ui/ListRow";
import { Notice } from "../../ui/Notice";
import { Sheet } from "../../ui/Sheet";
import { TextButton } from "../../ui/TextButton";
import { color, space, text } from "../../ui/theme";
import { useAllWaitingItems, useWaitingNotices, type PlacedWaitingItem } from "./useWaitingItems";
import { useWorkspace } from "./WorkspaceProvider";

export type WaitingItemsSheetProps = { open: boolean; onClose: () => void };

const FIRST_WORDS = 90;
const short = (words: string) => (words.length > FIRST_WORDS ? `${words.slice(0, FIRST_WORDS).trimEnd()}…` : words);

/** All messages that the server does not have yet, of every chat. It closes by itself when nothing is left. */
export function WaitingItemsSheet({ open, onClose }: WaitingItemsSheetProps) {
  const w = useWorkspace();
  const { items, problem, share, edit, retry, cancel, discard } = useAllWaitingItems();
  const { notices, dismiss } = useWaitingNotices();
  const [deleting, setDeleting] = useState("");
  const chosen = items.find(({ id }) => id === deleting);

  const empty = !items.length && !notices.length;
  useEffect(() => {
    if (open && empty) onClose();
  }, [open, empty, onClose]);

  const chatOf = (id: string) => {
    const chat = w.conversations.find((one) => one.id === id);
    return chat?.peerName || chat?.title || "A chat";
  };
  function editIn({ id, conversationId }: PlacedWaitingItem) {
    edit(id);
    // Still there: the message box of that chat is not empty, and the sheet says so
    if (offlineStore.items().some((send) => send.id === id)) return;
    onClose();
    w.select(conversationId);
    router.push({ pathname: "/chat/[id]", params: { id: conversationId, company: w.company } });
  }

  return (
    <Sheet open={open && !empty} title="Waiting to send" onClose={onClose} error={problem || undefined}>
      {items.map((item, at) => (
        <View key={item.id} testID="waiting-item">
          <ListRow
            title={short(item.text)}
            lead={<IconBox icon={item.clock ? icons.time : icons.failed} of={item.clock ? "grey" : "red"} />}
            second={<Text style={styles.words}>{`${chatOf(item.conversationId)}\n${item.words}`}</Text>}
            spokenLabel={[short(item.text), chatOf(item.conversationId), item.words].join(", ")}
            first={at === 0}
          />
          <View style={styles.actions}>
            {item.canRetry ? <TextButton small label="Try again" onPress={() => retry(item.id)} /> : null}
            {item.canEdit ? <TextButton small label="Edit" onPress={() => editIn(item)} /> : null}
            <TextButton small label="Share text" onPress={() => share(item.text)} />
            {item.canCancel || item.canDiscard ? (
              <TextButton small label="Delete" onPress={() => setDeleting(item.id)} />
            ) : null}
          </View>
        </View>
      ))}
      {notices.length ? (
        <View style={styles.notices}>
          {notices.map((notice) => (
            <Notice
              key={notice.id}
              text={noticeText(notice).replace("this device", "this phone")}
              action={{ label: "OK", onPress: () => dismiss(notice.id) }}
            />
          ))}
        </View>
      ) : null}
      {/* Inside the sheet: an iPhone does not open a second window beside an open one */}
      <ConfirmSheet
        open={!!chosen}
        title="Delete this message?"
        detail="It will not be sent."
        confirmLabel="Delete"
        confirmIcon={icons.remove}
        danger
        final
        onConfirm={() => {
          if (chosen?.canCancel) cancel(chosen.id);
          else if (chosen) discard(chosen.id);
          setDeleting("");
        }}
        onClose={() => setDeleting("")}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  words: { ...text.meta, color: color.sub, flexShrink: 1 },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: space.lg,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  notices: { padding: space.lg, gap: space.md },
});
