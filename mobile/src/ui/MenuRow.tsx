import { Pressable, StyleSheet, Text, View } from "react-native";
import { usePressOnce } from "./Button";
import type { AppIcon } from "./icons";
import { border, color, keepsSize, size, space, stroke, text } from "./theme";

export type MenuRowProps = {
  icon: AppIcon;
  label: string;
  detail?: string; // what happens: "Nobody new can use it"
  onPress: () => void;
  danger?: boolean; // cannot be undone
  spokenLabel?: string;
  testID?: string;
};

// One action in a sheet or a small menu.
export function MenuRow({ icon: Icon, label, detail, onPress, danger = false, spokenLabel, testID }: MenuRowProps) {
  const press = usePressOnce(onPress);
  const ink = danger ? color.danger : color.ink;
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={spokenLabel ?? [label, detail].filter(Boolean).join(", ")}
      testID={testID}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Icon size={size.icon} color={ink} strokeWidth={stroke.icon} style={keepsSize} />
      <View style={styles.words}>
        <Text style={[text.rowTitle, { color: ink }]}>{label}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: size.menuRow - space.xxs, // 58 in the design
    paddingVertical: space.snug,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.wide,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderTopColor: color.line,
  },
  pressed: { backgroundColor: color.soft },
  words: { flex: 1, minWidth: 0 },
  detail: { ...text.meta, color: color.sub },
});
