import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { color, space, text } from "./theme";
import { useTextSize } from "./useMotion";

export type SectionTitleProps = {
  title: string;
  end?: ReactNode; // a TextButton: See all, Calendar
  tight?: boolean; // 8 above instead of 18: directly under buttons, as in Inbox
};

export function SectionTitle({ title, end, tight = false }: SectionTitleProps) {
  const { large } = useTextSize();
  return (
    <View style={[styles.line, tight && styles.tight]}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {/* A link is 44 high to press, but does not make the title higher */}
      {end ? <View style={!large && styles.end}>{end}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    paddingTop: space.lg + space.xxs, // 18 in the design
    paddingBottom: space.sm,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space.md,
  },
  end: { marginVertical: -space.near },
  tight: { paddingTop: space.sm },
  title: { ...text.section, color: color.ink, flexShrink: 1 },
});
