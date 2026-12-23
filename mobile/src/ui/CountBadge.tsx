import { StyleSheet, Text, View } from "react-native";
import { color, radius, size, space, text } from "./theme";

export type CountBadgeProps = {
  count: number;
  spokenLabel?: string; // "3 unread messages"
};

const MOST = 99;

// Number of new things. Nothing at 0.
export function CountBadge({ count, spokenLabel }: CountBadgeProps) {
  if (!(count > 0)) return null;
  return (
    <View style={styles.badge}>
      {/* The label is on the words: inside a row it is then read with the row */}
      <Text accessibilityLabel={spokenLabel ?? `${count} new`} style={styles.count}>
        {count > MOST ? `${MOST}+` : String(count)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    minWidth: size.countBadge,
    minHeight: size.countBadge,
    paddingHorizontal: space.snug,
    borderRadius: radius.pill,
    backgroundColor: color.orange,
    alignItems: "center",
    justifyContent: "center",
  },
  count: { ...text.count, color: color.onOrange },
});
