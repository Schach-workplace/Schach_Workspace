import { Pressable, StyleSheet, Text, View } from "react-native";
import { icons } from "./icons";
import { border, color, radius, size, space, stroke, text } from "./theme";

export type TickProps = {
  label: string; // the whole sentence: "I reviewed the receipt and the amount"
  on: boolean;
  onChange: (on: boolean) => void;
};

// A tick with its sentence. The whole row can be pressed. For checklists and "I reviewed this".
export function Tick({ label, on, onChange }: TickProps) {
  const Check = icons.check;
  return (
    <Pressable
      onPress={() => onChange(!on)}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      aria-checked={on}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={[styles.box, on && styles.ticked]}>
        {on ? <Check size={size.tickMark} color={color.white} strokeWidth={stroke.tick} /> : null}
      </View>
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: size.tickRow,
    paddingHorizontal: space.lg,
    paddingVertical: size.tickRowSpace,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "center",
    gap: space.wide,
  },
  pressed: { backgroundColor: color.soft },
  box: {
    width: size.tickBox,
    height: size.tickBox,
    borderRadius: radius.tick,
    borderWidth: border.control,
    borderColor: color.control,
    backgroundColor: color.card,
    alignItems: "center",
    justifyContent: "center",
  },
  ticked: { backgroundColor: color.ink, borderColor: color.ink },
  label: { ...text.body, color: color.ink, flex: 1, minWidth: 0 },
});
