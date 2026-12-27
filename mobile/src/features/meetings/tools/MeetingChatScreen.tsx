// No drawing: follows ChatInCall
// M9-T12.3: the chat of the meeting. Guests read and write it too. The chat of the group is another page
// (GroupChatReturn stands on it), so nobody writes to the wrong people by mistake (D-MEET-01).
import { useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { MeetingChatLine, MeetingLiveView } from "../../../../../shared/communication/meetingLive";
import { daysText, isForever } from "../../../../../shared/communication/policy";
import { useKeyboardOpen } from "../../../ui/ActionStrip";
import { ChoiceSwitch } from "../../../ui/ChoiceSwitch";
import { ConfirmSheet } from "../../../ui/ConfirmSheet";
import { copyText } from "../../../ui/copyText";
import { icons } from "../../../ui/icons";
import { Loading } from "../../../ui/Loading";
import { MenuRow } from "../../../ui/MenuRow";
import { useMessage } from "../../../ui/Message";
import { Notice } from "../../../ui/Notice";
import { Screen, type ScreenProps } from "../../../ui/Screen";
import { ScreenState } from "../../../ui/ScreenState";
import { Sheet } from "../../../ui/Sheet";
import { TextButton } from "../../../ui/TextButton";
import { color, space, text } from "../../../ui/theme";
import { useOwnText } from "../../../ui/useOwnText";
import { BarButton } from "../../chat/composer/BarButton";
import { MessageField } from "../../chat/composer/MessageField";
import { ReadOnlyLine } from "../../chat/composer/ReadOnlyLine";
import { clockWords, dayKey, dayWords } from "../../chat/logic/chatTime";
import { isBigEmoji } from "../../chat/parts/bigEmoji";
import { Bubble } from "../../chat/parts/Bubble";
import { DayChip } from "../../chat/parts/DayChip";
import { MessageText, linkActions } from "../../chat/parts/MessageText";
import type { MeetingLive } from "./useMeetingLive";

export type MeetingChatScreenProps = {
  /** useMeetingLive with reading: true while this page is open. */
  live: MeetingLive;
  title: string; // of the meeting
  onBack: () => void;
  /** Opens the chat of the group. Left out when this person is not in it. */
  onGroupChat?: () => void;
  /** useConnection().strip */
  connection?: ScreenProps["offlineAware"];
};

const nameOf = (line: MeetingChatLine) => line.authorName || (line.guest ? "Guest" : "Company member");

function whyReadOnly(view: MeetingLiveView): string {
  if (view.state === "cancelled") return "This meeting was cancelled.";
  if (view.state === "upcoming") return "You can write from 15 minutes before the start.";
  if (!view.live) return "The meeting is over. You can read the chat.";
  return "You can write when the host lets you in.";
}

export function MeetingChatScreen({ live, title, onBack, onGroupChat, connection = false }: MeetingChatScreenProps) {
  const say = useMessage();
  const { bottom } = useSafeAreaInsets();
  const keyboardOpen = useKeyboardOpen();
  const [chosen, setChosen] = useState<MeetingChatLine | null>(null);
  const [removing, setRemoving] = useState<MeetingChatLine | null>(null);
  const { view, chat, problem } = live;
  const typed = useOwnText(live.draft, (words) => {
    live.setDraft(words);
    if (problem) live.clearProblem();
  });
  const now = new Date();
  const newestFirst = [...chat].reverse();
  const onLinkFailed = () => say({ kind: "failed", title: "The link did not open", detail: "Your phone has no app for it." });

  async function remove(line: MeetingChatLine) {
    if (!(await live.removeLine(line.id))) return;
    setRemoving(null);
    say({ kind: "done", title: "Message removed", detail: "Nobody in the meeting can read it any more." });
  }

  const strip = !view ? undefined : live.canAct ? (
    <View>
      {problem && !removing ? (
        <View style={styles.above}>
          <Notice kind="red" text={problem} />
        </View>
      ) : null}
      <View style={[styles.bar, { paddingBottom: keyboardOpen ? space.sm : Math.max(bottom, space.block) }]}>
        <MessageField
          spokenLabel="Message to everyone in the meeting"
          {...typed}
          editable
          emojiOpen={false}
          onSelectionChange={() => {}}
          onFocus={() => {}}
        />
        <BarButton
          place="main"
          icon={icons.send}
          label="Send"
          busy={live.busy === "send"}
          busyLabel="Sending"
          testID="meeting-chat-send"
          onPress={() => void live.send()}
        />
      </View>
    </View>
  ) : (
    <ReadOnlyLine text={whyReadOnly(view)} />
  );

  return (
    <Screen
      testID="meeting-chat-page"
      title="Meeting chat"
      topBar={{ subtitle: title, onBack, backLabel: "Back to the meeting" }}
      scroll={false}
      offlineAware={connection}
      strip={strip}
    >
      <View style={styles.head}>
        {onGroupChat ? (
          <ChoiceSwitch
            label="Which chat"
            value="meeting"
            options={[
              { value: "meeting", label: "This meeting" },
              { value: "group", label: "Group chat" },
            ]}
            onChange={(next) => {
              if (next === "group") onGroupChat();
            }}
          />
        ) : null}
        <Text style={styles.who}>
          Everyone in the meeting can read this, also guests.
          {view?.retentionDays ? ` Messages are kept${isForever(view.retentionDays) ? "" : ` for ${daysText(view.retentionDays)}`}.` : ""}
        </Text>
        {view && live.loadError ? (
          <Notice kind="red" text={live.loadError} action={{ label: "Try again", onPress: live.retry }} />
        ) : null}
      </View>
      {!view && live.stopped ? (
        <ScreenState icon={icons.lock} title="You cannot open this chat" detail={live.loadError} />
      ) : !view && live.loadError ? (
        <ScreenState
          icon={icons.failed}
          title="The chat did not open"
          detail={live.loadError}
          action={{ label: "Try again", icon: icons.retry, onPress: live.retry }}
        />
      ) : !view ? (
        <Loading label="Opening the chat" />
      ) : (
        <FlatList
          data={newestFirst}
          inverted={newestFirst.length > 0}
          keyExtractor={(line) => line.id}
          testID="meeting-chat-messages"
          style={styles.list}
          contentContainerStyle={[styles.content, !newestFirst.length && styles.empty]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListHeaderComponent={
            view.chatMore ? (
              <TextButton
                small
                label={live.loading ? "Loading more messages…" : "Load more messages"}
                style={styles.more}
                onPress={live.retry}
              />
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.hello}>
              <Text accessibilityRole="header" style={styles.helloTitle}>
                No messages yet
              </Text>
              <Text style={styles.helloText}>
                {live.canAct ? "Write the first message to everyone in the meeting." : "Nobody wrote in this meeting."}
              </Text>
            </View>
          }
          renderItem={({ item, index }) => {
            const before = newestFirst[index + 1];
            const newDay = !before || dayKey(before.createdAt) !== dayKey(item.createdAt);
            const follows =
              !newDay && before.mine === item.mine && before.authorId === item.authorId && nameOf(before) === nameOf(item);
            return (
              <View>
                {newDay ? <DayChip label={dayWords(item.createdAt, now)} /> : null}
                <Bubble
                  name={nameOf(item)}
                  own={item.mine}
                  showName={!follows}
                  guest={item.guest}
                  words={item.body}
                  time={clockWords(item.createdAt)}
                  follows={follows}
                  bare={isBigEmoji(item.body)}
                  actions={linkActions(item.body, undefined, { onLinkFailed })}
                  onOptions={() => setChosen(item)}
                  testID="meeting-chat-line"
                >
                  <MessageText body={item.body} own={item.mine} onLinkFailed={onLinkFailed} />
                </Bubble>
              </View>
            );
          }}
        />
      )}

      <Sheet open={!!chosen} title="Message" onClose={() => setChosen(null)}>
        <MenuRow
          icon={icons.copy}
          label="Copy"
          testID="meeting-chat-copy"
          onPress={() => {
            if (chosen) void copyText(chosen.body, "Message", say);
            setChosen(null);
          }}
        />
        {live.host ? (
          <MenuRow
            danger
            icon={icons.remove}
            label="Remove for everyone"
            testID="meeting-chat-remove"
            onPress={() => {
              live.clearProblem();
              setRemoving(chosen);
              setChosen(null);
            }}
          />
        ) : null}
      </Sheet>
      <ConfirmSheet
        open={!!removing}
        title="Remove this message?"
        detail="Nobody in the meeting can read it any more."
        confirmLabel="Remove for everyone"
        confirmIcon={icons.remove}
        danger
        final
        busy={!!removing && live.busy === "remove" + removing.id}
        busyLabel="Removing…"
        error={removing && problem ? problem : undefined}
        onConfirm={() => {
          if (removing) void remove(removing);
        }}
        onClose={() => {
          live.clearProblem();
          setRemoving(null);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { paddingTop: space.md, paddingHorizontal: space.lg, gap: space.sm },
  who: { ...text.meta, color: color.sub },
  above: { padding: space.md, backgroundColor: color.page },
  bar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.sm,
    paddingTop: space.sm,
    paddingHorizontal: space.sm,
    backgroundColor: color.bar,
  },
  list: { flex: 1 },
  content: { paddingVertical: space.md, paddingHorizontal: space.near },
  empty: { flexGrow: 1, justifyContent: "center" },
  more: { alignSelf: "center" },
  hello: { alignItems: "center", gap: space.snug, padding: space.xl },
  helloTitle: { ...text.section, color: color.ink, textAlign: "center" },
  helloText: { ...text.body, color: color.sub, textAlign: "center" },
});
