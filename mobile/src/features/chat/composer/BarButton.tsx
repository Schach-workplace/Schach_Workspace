import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type TextStyle } from "react-native";
import { usePressOnce } from "../../../ui/Button";
import type { AppIcon } from "../../../ui/icons";
import { color, radius, size, space, stroke, text } from "../../../ui/theme";

// main: the round orange button. bar: on charcoal. pill: in the grey pill of a voice note. field: in the white field
export type BarButtonPlace = "main" | "bar" | "pill" | "field";

export type BarButtonProps = {
  place: BarButtonPlace;
  label: string; // spoken, the sign alone says nothing
  icon?: AppIcon;
  sign?: string; // letters instead of an icon: "I", "1."
  signStyle?: StyleProp<TextStyle>;
  onPress: () => void;
  busy?: boolean;
  busyLabel?: string; // "Sending"
  expanded?: boolean; // it opens a panel
  testID?: string;
};

// The round buttons in and around the message box. They exist only here.
export function BarButton({
  place,
  label,
  icon: Icon,
  sign,
  signStyle,
  onPress,
  busy = false,
  busyLabel,
  expanded,
  testID,
}: BarButtonProps) {
  const press = usePressOnce(onPress, busy);
  const ink = place === "main" ? color.onOrange : place === "field" ? color.sub : color.onBar;
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={busy && busyLabel ? busyLabel : label}
      aria-busy={busy}
      aria-expanded={expanded}
      testID={testID}
      style={({ pressed }) => [styles.button, styles[place], pressed && !busy && PRESSED[place]]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={ink} />
      ) : Icon ? (
        <Icon size={size.topBarIcon} color={ink} strokeWidth={stroke.icon} />
      ) : (
        <Text style={[styles.sign, { color: ink }, signStyle]}>{sign}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: radius.pill },
  main: { width: size.composer, height: size.composer, backgroundColor: color.orange },
  bar: { minWidth: size.topBarBack, minHeight: size.composer, paddingHorizontal: space.xs },
  pill: { width: size.topBarAction, height: size.topBarBack },
  field: { width: size.touch, height: size.touch },
  sign: text.rowTitle,
  mainPressed: { backgroundColor: color.orangePressed },
  darkPressed: { backgroundColor: color.barRaised },
  pillPressed: { backgroundColor: color.sub },
  fieldPressed: { backgroundColor: color.soft },
});

const PRESSED = {
  main: styles.mainPressed,
  bar: styles.darkPressed,
  pill: styles.pillPressed,
  field: styles.fieldPressed,
};
