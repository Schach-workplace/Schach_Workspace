import { Pressable, StyleSheet, Text, View } from "react-native";
import { spokenField } from "./Field";
import { icons } from "./icons";
import { border, color, radius, size, space, stroke, text } from "./theme";

export type RadioRowProps = {
  label: string;
  detail?: string;
  selected: boolean;
  onPress: () => void;
  multiple?: boolean; // several rows can be chosen: a square box and the role of a tick box
};

// One choice in a list, usually in a sheet. The mark at the right is a circle, or a square for several choices.
export function RadioRow({ label, detail, selected, onPress, multiple = false }: RadioRowProps) {
  const Check = icons.check;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={multiple ? "checkbox" : "radio"}
      accessibilityLabel={spokenField(label, detail)}
      aria-checked={selected}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.words}>
        <Text style={styles.label}>{label}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
      <View style={[styles.mark, multiple && styles.square, selected && styles.marked]}>
        {selected ? <Check size={size.buttonIcon} color={color.white} strokeWidth={stroke.tick} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: size.menuRow - space.xxs, // 58 in the design
    paddingHorizontal: space.lg,
    paddingVertical: space.snug,
    borderTopWidth: border.line,
    borderTopColor: color.line,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "center",
    gap: space.wide,
  },
  pressed: { backgroundColor: color.soft },
  words: { flex: 1, minWidth: 0 },
  label: { ...text.value, color: color.ink },
  detail: { ...text.meta, color: color.sub },
  mark: {
    width: size.tickBox,
    height: size.tickBox,
    borderRadius: radius.pill,
    borderWidth: border.control,
    borderColor: color.control,
    backgroundColor: color.card,
    alignItems: "center",
    justifyContent: "center",
  },
  square: { borderRadius: radius.tick },
  marked: { backgroundColor: color.ink, borderColor: color.ink },
});
