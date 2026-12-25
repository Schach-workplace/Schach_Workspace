import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Card } from "./Card";
import { icons } from "./icons";
import { border, color, keepsSize, size, space, stroke, text } from "./theme";

export type FoldCardProps = {
  title: string; // "More details"
  summary?: string; // "1 of 14 filled"
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
};

// Things that most people do not need stay folded. The short line says what is inside.
export function FoldCard({ title, summary, open, onToggle, children }: FoldCardProps) {
  const Arrow = open ? icons.collapse : icons.expand;
  return (
    <Card flush>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={[title, summary].filter(Boolean).join(", ")}
        aria-expanded={open}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <View style={styles.words}>
          <Text style={styles.title}>{title}</Text>
          {summary ? <Text style={styles.summary}>{summary}</Text> : null}
        </View>
        <Arrow size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} style={keepsSize} />
      </Pressable>
      {open ? <View style={styles.content}>{children}</View> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: {
    minHeight: size.menuRow,
    paddingVertical: space.near,
    paddingHorizontal: space.wide,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  pressed: { backgroundColor: color.soft },
  words: { flex: 1, gap: space.xxs },
  title: { ...text.rowTitle, color: color.ink },
  summary: { ...text.meta, color: color.sub },
  content: { padding: space.wide, gap: space.wide, borderTopWidth: border.line, borderTopColor: color.line },
});
