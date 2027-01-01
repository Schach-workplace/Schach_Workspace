// "Minutes on", beside the red sign of a recording. It is there as long as the meeting is written down.
import { StyleSheet, Text, View } from "react-native";
import { minutesLine, minutesTitle, type MeetingMinutes } from "../../../../../shared/communication/meetingMinutes";
import { icons } from "../../../ui/icons";
import { color, size, space, stroke, text } from "../../../ui/theme";

export type MinutesSignProps = { minutes: Pick<MeetingMinutes, "state" | "reason"> | null };

export function MinutesSign({ minutes }: MinutesSignProps) {
  if (minutes?.state !== "listening") return null;
  const word = minutesTitle(minutes);
  return (
    <View
      accessible
      accessibilityLabel={`${word}. ${minutesLine(minutes)}`}
      accessibilityLiveRegion="polite"
      testID="minutes-sign"
      style={styles.sign}
    >
      <icons.minutes size={size.metaIcon} color={color.onBar} strokeWidth={stroke.icon} />
      <Text style={styles.word}>{word}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  sign: { flexDirection: "row", alignItems: "center", gap: space.snug },
  word: { ...text.metaStrong, color: color.onBar },
});
