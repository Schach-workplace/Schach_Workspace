import { useRef } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from "react-native";
import type { AppIcon } from "./icons";
import { border, color, keepsSize, radius,size, space, stroke, text } from "./theme";

// primary: the ONE main action of a screen. dark: small action inside a row or card.
// line: every other action on white. onDark: second action on charcoal. danger: cannot be undone.
export type ButtonKind = "primary" | "dark" | "line" | "onDark" | "danger";

const KIND: Record<ButtonKind, { fill: string; pressed: string; words: string; edge: string }> = {
  primary: { fill: color.orange, pressed: color.orangePressed, words: color.onOrange, edge: color.orange },
  dark: { fill: color.ink, pressed: color.barRaised, words: color.white, edge: color.ink },
  line: { fill: color.card, pressed: color.soft, words: color.ink, edge: color.control },
  onDark: { fill: "transparent", pressed: color.barRaised, words: color.onBar, edge: color.onBarSub },
  danger: { fill: color.danger, pressed: color.dangerPressed, words: color.white, edge: color.danger },
};

// Two taps this close together are one double tap
const DOUBLE_TAP_MS = 400;

// `busy` comes from the caller one render later. A fast second tap can arrive before that,
// so the time of the last accepted tap is kept here, without waiting for a render.
export function usePressOnce(onPress: () => void, busy = false): () => void {
  const last = useRef(0);
  return () => {
    const now = Date.now();
    // abs: the clock of the phone can be set back
    if (busy || Math.abs(now - last.current) < DOUBLE_TAP_MS) return;
    last.current = now;
    onPress();
  };
}

export type ButtonProps = {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: AppIcon;
  iconAfter?: boolean; // only for "go on" arrows
  tight?: boolean; // 15 instead of 18 at the sides: two decisions side by side, as Decline and Accept
  busy?: boolean;
  busyLabel?: string; // "Saving…"
  spokenLabel?: string; // when the visible word needs more context: "Join Podium drawings review"
  style?: StyleProp<ViewStyle>; // position only, never a new height or colour
  testID?: string;
};

// A button is only as wide as its words. It is never greyed out: a note says what is missing.
export function Button({
  label,
  onPress,
  kind = "line",
  icon: Icon,
  iconAfter = false,
  tight = false,
  busy = false,
  busyLabel,
  spokenLabel,
  style,
  testID,
}: ButtonProps) {
  const press = usePressOnce(onPress, busy);
  const look = KIND[kind];
  const working = busy && busyLabel ? busyLabel : null;
  const mark = busy ? (
    <ActivityIndicator size="small" color={look.words} />
  ) : Icon ? (
    <Icon size={size.buttonIcon} color={look.words} strokeWidth={stroke.icon} style={keepsSize} />
  ) : null;
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={working ?? spokenLabel ?? label}
      aria-busy={busy}
      testID={testID}
      style={({ pressed }) => [
        styles.button,
        tight && styles.tight,
        { backgroundColor: pressed && !busy ? look.pressed : look.fill, borderColor: look.edge },
        style,
      ]}
    >
      {iconAfter ? null : mark}
      <Text style={[styles.label, { color: look.words }]}>{working ?? label}</Text>
      {iconAfter ? mark : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    minHeight: size.button,
    paddingHorizontal: space.lg + space.xxs, // 18 in the design
    paddingVertical: space.sm,
    borderRadius: radius.button,
    borderWidth: border.button,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  tight: { paddingHorizontal: space.lg - border.line }, // 15 in the design
  label: { ...text.label, flexShrink: 1 },
});
