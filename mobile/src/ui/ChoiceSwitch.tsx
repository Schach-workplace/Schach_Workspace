import { Pressable, StyleSheet, Text, View } from "react-native";
import { color, radius, size, space, text } from "./theme";
import { useTextSize } from "./useMotion";

export type ChoiceSwitchProps<T extends string> = {
  label: string; // spoken name of the group: "Priority"
  options: readonly { value: T; label: string; spokenLabel?: string }[]; // 2 to 4 short words. More: open a sheet
  value: T;
  onChange: (value: T) => void;
  equal?: boolean; // parts of the same width, as on New task. With large text each is as wide as its word
};

// One soft track, the chosen part is filled. For filters (All, Unread) and small choices (Priority).
export function ChoiceSwitch<T extends string>({ label, options, value, onChange, equal = false }: ChoiceSwitchProps<T>) {
  const { large } = useTextSize();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.track}>
      {options.map((option) => {
        const chosen = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => {
              if (!chosen) onChange(option.value);
            }}
            accessibilityRole="radio"
            accessibilityLabel={option.spokenLabel ?? option.label}
            aria-checked={chosen}
            style={({ pressed }) => [styles.part, equal && !large && styles.equal, chosen ? styles.chosen : pressed && styles.pressed]}
          >
            <Text style={[styles.label, chosen && styles.chosenLabel]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  // It wraps: with large text a switch may become two lines
  track: { flexDirection: "row", flexWrap: "wrap", borderRadius: radius.choice, backgroundColor: color.track },
  part: {
    flexGrow: 1,
    maxWidth: "100%",
    minWidth: size.touch,
    minHeight: size.switch,
    paddingHorizontal: space.near,
    paddingVertical: space.xs,
    borderRadius: radius.choice,
    alignItems: "center",
    justifyContent: "center",
  },
  equal: { flexBasis: 0, paddingHorizontal: space.xs },
  chosen: { backgroundColor: color.ink },
  pressed: { backgroundColor: color.line },
  label: { ...text.label, color: color.ink, textAlign: "center" },
  chosenLabel: { color: color.white },
});
