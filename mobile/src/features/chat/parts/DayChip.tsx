import { StyleSheet, Text, View } from "react-native";
import { border, color, radius, space, text } from "../../../ui/theme";

export type DayChipProps = { label: string }; // "Today", "Monday, 21 December"

// The day above its first message. A heading, so a screen reader can jump from day to day
export function DayChip({ label }: DayChipProps) {
  return (
    <View style={styles.chip}>
      <Text accessibilityRole="header" style={styles.words}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignSelf: "center",
    maxWidth: "100%",
    paddingVertical: space.xs,
    paddingHorizontal: space.md,
    borderWidth: border.line,
    borderColor: color.line,
    borderRadius: radius.chip,
    backgroundColor: color.card,
  },
  words: { ...text.metaSemi, color: color.sub, textAlign: "center" },
});
