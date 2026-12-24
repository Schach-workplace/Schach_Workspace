// No drawing: follows MeetingTools and the quick reactions of a chat message
// M9-T13.3: the six emoji at the top of Meeting tools.
import { StyleSheet, View } from "react-native";
import { MEETING_REACTIONS } from "../../../../../shared/communication/meetingLive";
import { space, text } from "../../../ui/theme";
import { BarButton } from "../../chat/composer/BarButton";

export type ReactionRowProps = { onReact: (emoji: string) => void };

export function ReactionRow({ onReact }: ReactionRowProps) {
  return (
    <View testID="meeting-reactions" style={styles.row}>
      {MEETING_REACTIONS.map(({ emoji, name }) => (
        <BarButton
          key={emoji}
          place="field"
          sign={emoji}
          signStyle={text.emojiReaction}
          label={`React: ${name}`}
          onPress={() => onReact(emoji)}
        />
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
});
