// M8-T04.2: the bar of a running call: back, name, "4:12, voice call", how many people, chat.
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { icons } from "../../../ui/icons";
import { color, size, space, stroke, text } from "../../../ui/theme";
import { IconButton, TopBar } from "../../../ui/TopBar";

export type CallTopBarProps = {
  title: string;
  subtitle: string;
  /** Makes the call small. The call goes on. */
  onBack: () => void;
  people: number;
  /** Left out: the number is only shown. */
  onPeople?: () => void;
  onChat: () => void;
  /** New messages came during the call. */
  news?: boolean;
};

export function CallTopBar({ title, subtitle, onBack, people, onPeople, onChat, news = false }: CallTopBarProps) {
  const { top } = useSafeAreaInsets();
  const spoken = `People in the call, ${people}`;
  const count = <Text style={styles.count}>{people}</Text>;
  return (
    <View style={styles.bar}>
      <View style={styles.title}>
        <TopBar call title={title} subtitle={subtitle} onBack={onBack} backLabel="Back to chat. The call keeps running" />
      </View>
      <View style={[styles.side, { paddingTop: top }]}>
        {onPeople ? (
          <View style={styles.people}>
            <IconButton icon={icons.people} label={spoken} onPress={onPeople} testID="call-people" />
            <View aria-hidden pointerEvents="none">
              {count}
            </View>
          </View>
        ) : (
          <View accessible accessibilityLabel={spoken} testID="call-people" style={[styles.people, styles.onlyShown]}>
            <icons.people size={size.topBarIcon} color={color.onBar} strokeWidth={stroke.icon} />
            {count}
          </View>
        )}
        <View>
          <IconButton icon={icons.chat} label={news ? "Chat, new messages" : "Chat"} onPress={onChat} testID="call-chat" />
          {news ? <View pointerEvents="none" testID="call-chat-news" style={styles.dot} /> : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", backgroundColor: color.bar },
  title: { flex: 1, minWidth: 0 },
  side: { flexDirection: "row", alignItems: "center", paddingRight: space.xs, paddingBottom: size.topBarBottom },
  people: { flexDirection: "row", alignItems: "center", paddingRight: space.xs },
  onlyShown: { minHeight: size.topBar, gap: space.snug, paddingLeft: space.near },
  count: { ...text.rowTitleHeavy, color: color.onBar },
  dot: {
    position: "absolute",
    top: space.sm,
    right: space.snug,
    width: size.unread + space.xs,
    height: size.unread + space.xs,
    borderRadius: (size.unread + space.xs) / 2,
    borderWidth: space.xxs,
    borderColor: color.bar,
    backgroundColor: color.orange,
  },
});
