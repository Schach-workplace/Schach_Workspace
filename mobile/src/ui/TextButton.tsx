import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from "react-native";
import { usePressOnce } from "./Button";
import type { AppIcon } from "./icons";
import { color, keepsSize, size, space, stroke, text } from "./theme";

export type TextButtonProps = {
  label: string;
  onPress: () => void;
  spokenLabel?: string; // "Change status", when the word alone says too little
  icon?: AppIcon;
  small?: boolean; // 15 instead of 16: "Mark all read" above a list
  onDark?: boolean; // white words on charcoal
  style?: StyleProp<ViewStyle>; // position only
  testID?: string;
};

// An underlined word that acts: Change, Calendar, Try again. Never orange words on white.
export function TextButton({
  label,
  onPress,
  spokenLabel,
  icon: Icon,
  small = false,
  onDark = false,
  style,
  testID,
}: TextButtonProps) {
  const press = usePressOnce(onPress);
  const tint = onDark ? color.onBar : color.ink;
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={spokenLabel ?? label}
      testID={testID}
      style={({ pressed }) => [styles.button, pressed && styles.pressed, style]}
    >
      {Icon ? <Icon size={size.buttonIcon} color={tint} strokeWidth={stroke.icon} style={keepsSize} /> : null}
      <Text style={[small ? text.metaStrong : text.label, styles.label, { color: tint }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: size.touch,
    minWidth: size.touch,
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.snug,
  },
  pressed: { opacity: 0.6 },
  label: { textDecorationLine: "underline", flexShrink: 1 },
});
