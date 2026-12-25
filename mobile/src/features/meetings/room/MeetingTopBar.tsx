// M9-T10.1: the bar of a running meeting. Like the bar of a call, and an orange dot on People while somebody waits.
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { icons } from "../../../ui/icons";
import { color, size, space, text } from "../../../ui/theme";
import { IconButton, TopBar } from "../../../ui/TopBar";
import { peopleCount } from "./meetingPeople";

export type MeetingTopBarProps = {
  title: string;
  subtitle: string;
  /** Makes the meeting small. It goes on. */
  onBack: () => void;
  people: number;
  waiting: number;
  onPeople: () => void;
  onChat: () => void;
  /** New messages came during the meeting. */
  news: boolean;
};

export function MeetingTopBar({ title, subtitle, onBack, people, waiting, onPeople, onChat, news }: MeetingTopBarProps) {
  const { top } = useSafeAreaInsets();
  const spoken = `People in the meeting, ${people}${waiting ? `. ${peopleCount(waiting)} waiting to join` : ""}`;
  return (
    <View style={styles.bar}>
      <View style={styles.title}>
        <TopBar call title={title} subtitle={subtitle} onBack={onBack} backLabel="Back to chat. The meeting keeps running" />
      </View>
      <View style={[styles.side, { paddingTop: top }]}>
        <View style={styles.people}>
          <IconButton icon={icons.people} label={spoken} onPress={onPeople} testID="meeting-people" />
          {waiting ? <View pointerEvents="none" testID="meeting-people-waiting" style={[styles.dot, styles.onPeople]} /> : null}
          <View aria-hidden pointerEvents="none">
            <Text style={styles.count}>{people}</Text>
          </View>
        </View>
        <View>
          <IconButton
            icon={icons.chat}
            label={news ? "Meeting chat, new messages" : "Meeting chat"}
            onPress={onChat}
            testID="meeting-chat"
          />
          {news ? <View pointerEvents="none" testID="meeting-chat-news" style={[styles.dot, styles.onChat]} /> : null}
        </View>
      </View>
    </View>
  );
}

const DOT = size.unread + space.xs; // 12 with its edge

const styles = StyleSheet.create({
  bar: { flexDirection: "row", backgroundColor: color.bar },
  title: { flex: 1, minWidth: 0 },
  side: { flexDirection: "row", alignItems: "center", paddingRight: space.xs, paddingBottom: size.topBarBottom },
  people: { flexDirection: "row", alignItems: "center", paddingRight: space.xs },
  count: { ...text.rowTitleHeavy, color: color.onBar },
  dot: {
    position: "absolute",
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    borderWidth: space.xxs,
    borderColor: color.bar,
    backgroundColor: color.orange,
  },
  onPeople: { top: space.snug, left: space.block },
  onChat: { top: space.snug, right: space.xs },
});
