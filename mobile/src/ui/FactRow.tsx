import { StyleSheet, Text, View } from "react-native";
import type { AppIcon } from "./icons";
import { TextButton } from "./TextButton";
import { border, color, size, space, stroke, text } from "./theme";
import { useTextSize } from "./useMotion";

export type FactRowProps = {
  icon: AppIcon;
  label: string; // "Vendor"
  value: string; // "Sample Safety Academy"
  action?: string; // the word at the right: "Change"
  onPress?: () => void;
};

// One fact in a white block: icon, name of the fact, the fact, and maybe a word to tap.
export function FactRow({ icon: Icon, label, value, action, onPress }: FactRowProps) {
  const { large } = useTextSize();
  return (
    <View style={styles.row}>
      <View accessible accessibilityLabel={`${label}, ${value}`} style={styles.fact}>
        <Icon size={size.fieldIcon} color={color.ink} strokeWidth={stroke.icon} />
        <View style={[styles.words, large && styles.stacked]}>
          <Text style={[styles.label, !large && styles.column]}>{label}</Text>
          <Text style={[styles.value, !large && styles.rest]}>{value}</Text>
        </View>
      </View>
      {action && onPress ? <TextButton label={action} spokenLabel={`${action}, ${label}`} onPress={onPress} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: size.button, // 46 in the design
    paddingHorizontal: space.lg,
    borderTopWidth: border.line,
    borderTopColor: color.line,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  fact: { flex: 1, paddingVertical: space.sm, flexDirection: "row", alignItems: "center", gap: space.md },
  words: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.md },
  stacked: { flexDirection: "column", alignItems: "flex-start", gap: 0 },
  label: { ...text.note, color: color.sub },
  column: { width: 92 }, // the facts of one block stand under each other
  value: { ...text.label, color: color.ink },
  rest: { flex: 1 },
});
