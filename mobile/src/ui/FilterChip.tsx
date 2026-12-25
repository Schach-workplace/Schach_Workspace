import { Pressable, StyleSheet, Text } from "react-native";
import { icons, type AppIcon } from "./icons";
import { border, color, keepsSize, radius,size, space, stroke, text } from "./theme";

export type FilterChipProps = {
  label: string; // "Late only", "Filters"
  icon?: AppIcon;
  on?: boolean; // leave it out for a chip that opens a sheet
  onPress: () => void;
  // one: exactly one chip of the row can be on, as in Today, Tomorrow, In a week, Pick a date
  choice?: "any" | "one";
  spokenLabel?: string;
  testID?: string;
};

// Turns one filter on or off, or opens the filter sheet. When it is on it is dark AND has a tick.
export function FilterChip({ label, icon, on, onPress, choice = "any", spokenLabel, testID }: FilterChipProps) {
  const Icon = on ? icons.check : icon;
  const one = choice === "one";
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={on === undefined ? "button" : one ? "radio" : "checkbox"}
      accessibilityLabel={spokenLabel ?? label}
      aria-checked={on}
      testID={testID}
      style={({ pressed }) => [styles.chip, one && styles.one, on ? styles.on : pressed && styles.pressed]}
    >
      {Icon ? (
        <Icon
          size={one ? size.metaIcon : size.buttonIcon}
          color={on ? color.white : color.ink}
          strokeWidth={on ? stroke.strong : stroke.icon}
          style={keepsSize}
        />
      ) : null}
      <Text style={[styles.label, on && styles.onLabel]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    minHeight: size.button,
    paddingHorizontal: space.wide,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    borderWidth: border.button,
    borderColor: color.control,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  one: { minHeight: size.touch, gap: space.snug },
  on: { backgroundColor: color.ink, borderColor: color.ink },
  pressed: { backgroundColor: color.soft },
  label: { ...text.label, color: color.ink, flexShrink: 1 },
  onLabel: { color: color.white },
});
