import { StyleSheet, Text, View } from "react-native";
import type { AppIcon } from "../../ui/icons";
import { TextButton } from "../../ui/TextButton";
import { border, color, size, space, stroke, text } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";

export type TaskDetailRow = {
  icon: AppIcon;
  label: string; // "Department"
  value: string; // "Finance"
  action?: { label: string; spokenLabel: string; onPress: () => void; testID?: string }; // "Open"
};

export type TaskDetailRowsProps = { rows: readonly TaskDetailRow[] };

// The white block "Details" of a task: name of the fact above the fact, one line between two rows.
export function TaskDetailRows({ rows }: TaskDetailRowsProps) {
  const { large } = useTextSize();
  return (
    <View style={styles.block}>
      {rows.map(({ icon: Icon, label, value, action }, at) => (
        <View key={label} style={[styles.row, at > 0 && styles.next, large && styles.wrap]}>
          <View accessible accessibilityLabel={`${label}, ${value}`} style={styles.fact}>
            <Icon size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
            <View style={styles.words}>
              <Text style={styles.label}>{label}</Text>
              <Text style={styles.value}>{value}</Text>
            </View>
          </View>
          {action ? (
            <TextButton
              label={action.label}
              spokenLabel={action.spokenLabel}
              onPress={action.onPress}
              testID={action.testID}
              style={styles.action}
            />
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    marginBottom: space.xl,
    backgroundColor: color.card,
    borderTopWidth: border.line,
    borderBottomWidth: border.line,
    borderColor: color.line,
  },
  row: {
    minHeight: size.menuRow,
    paddingVertical: space.snug,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  wrap: { flexWrap: "wrap" },
  next: { borderTopWidth: border.line, borderTopColor: color.line },
  fact: { flex: 1, minWidth: 160, flexDirection: "row", alignItems: "center", gap: space.md },
  action: { justifyContent: "flex-end" }, // short words ("Ask") end at the same edge as long ones
  words: { flex: 1, minWidth: 0 },
  label: { ...text.meta, color: color.sub },
  value: { ...text.rowTitle, color: color.ink },
});
