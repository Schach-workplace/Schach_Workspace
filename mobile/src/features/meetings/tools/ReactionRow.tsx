// No drawing: follows MeetingTools and the quick reactions of a chat message
// M9-T13.3: the six emoji at the top of Meeting tools.
import { StyleSheet, View } from "react-native";
import { MEETING_REACTIONS } from "../../../../../shared/communication/meetingLive";
import { space, text } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import { BarButton } from "../../chat/composer/BarButton";

export type ReactionRowProps = { onReact: (emoji: string) => void };

export function ReactionRow({ onReact }: ReactionRowProps) {
  const { large } = useTextSize();
  return (
    <View testID="meeting-reactions" style={[styles.row, large && styles.large]}>
      {MEETING_REACTIONS.map(({ emoji, name }) => (
        <View key={emoji} style={large && styles.third}>
          <BarButton
            place="field"
            sign={emoji}
            signStyle={text.emojiReaction}
            label={`React: ${name}`}
            onPress={() => onReact(emoji)}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  large: { rowGap: space.md },
  third: { width: "33%", alignItems: "center" }, // large text: three in a line, so that no sign lies over another
});
