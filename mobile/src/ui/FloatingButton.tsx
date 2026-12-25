import { Pressable, StyleSheet, Text, View } from "react-native";
import { usePressOnce } from "./Button";
import type { AppIcon } from "./icons";
import { border, color, floatingShadow, keepsSize, radius, size, space, stroke, text } from "./theme";
import { useTextSize } from "./useMotion";

export type FloatingAction = {
  label: string;
  icon: AppIcon;
  onPress: () => void;
  spokenLabel?: string;
  testID?: string;
};

export type FloatingButtonProps = {
  main: FloatingAction;
  second?: FloatingAction; // quiet white one, left of the main one
};

// Free space at the end of the list, so its last row is never under the button (80), at normal text size.
export const FLOATING_SPACE = size.floating + 2 * space.wide;

// The same for the text size of the phone. With larger text the button is higher, and its words can need two lines.
// Two buttons then stand under each other. Screen adds the space by itself. A page with its own list puts it in contentContainerStyle.
export function useFloatingSpace(buttons: 1 | 2 = 1): number {
  const { scale } = useTextSize();
  if (!(scale > 1)) return FLOATING_SPACE;
  const twoLines = 2 * text.label.lineHeight * scale + 2 * space.sm + 2 * border.button;
  const height = Math.max(size.floating, twoLines);
  return Math.ceil(buttons * height + (buttons - 1) * space.near) + 2 * space.wide;
}

// The main action of a LIST page: New task, New chat, New meeting. Give it to <Screen floating>.
export function FloatingButton({ main, second }: FloatingButtonProps) {
  return (
    <View pointerEvents="box-none" style={styles.place}>
      {second ? <Pill {...second} quiet /> : null}
      <Pill {...main} />
    </View>
  );
}

function Pill({ label, icon: Icon, onPress, spokenLabel, testID, quiet = false }: FloatingAction & { quiet?: boolean }) {
  const press = usePressOnce(onPress);
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={spokenLabel ?? label}
      testID={testID}
      style={({ pressed }) => [
        styles.pill,
        floatingShadow,
        quiet
          ? { backgroundColor: pressed ? color.soft : color.card, borderColor: color.line }
          : { backgroundColor: pressed ? color.orangePressed : color.orange, borderColor: color.orange },
      ]}
    >
      <Icon size={size.buttonIcon} color={color.onOrange} strokeWidth={stroke.icon} style={keepsSize} />
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // As wide as the page, so that two buttons with large text go under each other
  place: {
    position: "absolute",
    left: space.wide,
    right: space.wide,
    bottom: space.wide,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: space.near,
  },
  pill: {
    maxWidth: "100%",
    minHeight: size.floating,
    paddingHorizontal: space.lg + space.xxs, // 18 in the design
    paddingVertical: space.sm,
    borderRadius: radius.floating,
    borderWidth: border.button,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  label: { ...text.label, color: color.onOrange, flexShrink: 1 },
});
