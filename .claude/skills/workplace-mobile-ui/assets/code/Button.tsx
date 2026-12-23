import type { LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import { color, font, radius, size } from './theme';

// primary: the ONE main action of a screen. dark: small action inside a row or card.
// line: every other action on white. onDark: second action on charcoal. danger: cannot be undone.
export type ButtonKind = 'primary' | 'dark' | 'line' | 'onDark' | 'danger';

const KIND: Record<ButtonKind, { bg: string; pressed: string; fg: string; edge: string }> = {
  primary: { bg: color.orange, pressed: color.orangePressed, fg: color.onOrange, edge: color.orange },
  dark: { bg: color.ink, pressed: color.barRaised, fg: color.white, edge: color.ink },
  line: { bg: color.card, pressed: color.soft, fg: color.ink, edge: color.control },
  onDark: { bg: 'transparent', pressed: color.barRaised, fg: color.onBar, edge: color.onBarSub },
  danger: { bg: color.danger, pressed: color.dangerPressed, fg: color.white, edge: color.danger },
};

type Props = {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: LucideIcon;
  iconAfter?: boolean; // only for "go on" arrows
  busy?: boolean;
  busyLabel?: string; // "Saving…"
  spokenLabel?: string; // when the visible word needs more context, e.g. "Join Podium drawings review"
  style?: StyleProp<ViewStyle>; // position only, never a new height or colour
};

// A button is only as wide as its words. Do not stretch it to the full width of the screen.
export function Button({ label, onPress, kind = 'line', icon: Icon, iconAfter, busy, busyLabel, spokenLabel, style }: Props) {
  const k = KIND[kind];
  const mark = busy ? <ActivityIndicator size="small" color={k.fg} /> : Icon ? <Icon size={size.buttonIcon} color={k.fg} strokeWidth={2} /> : null;
  return (
    <Pressable
      onPress={busy ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={spokenLabel ?? label}
      accessibilityState={{ busy: !!busy }}
      style={({ pressed }) => [styles.base, { backgroundColor: pressed ? k.pressed : k.bg, borderColor: k.edge }, style]}
    >
      {!iconAfter && mark}
      <Text style={[styles.label, { color: k.fg }]}>{busy && busyLabel ? busyLabel : label}</Text>
      {iconAfter && mark}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: size.button,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: radius.button,
    borderWidth: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    alignSelf: 'flex-start',
  },
  label: { fontFamily: font.bold, fontSize: 16, lineHeight: 20, flexShrink: 1 },
});
