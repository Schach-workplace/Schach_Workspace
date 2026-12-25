import { Pressable, StyleSheet, Text, View } from "react-native";
import { usePressOnce } from "./Button";
import type { Tone } from "./IconBox";
import type { AppIcon } from "./icons";
import { percentOf } from "./ProgressBar";
import { color, keepsSize, radius,size, space, stroke, text, tone as tones } from "./theme";
import { useTextSize } from "./useMotion";

export type BarRowProps = {
  label: string;
  value: number;
  max: number;
  icon?: AppIcon;
  tone?: Tone; // grey draws the bar in ink
  valueText?: string; // instead of the number: "46 h", an amount
  small?: boolean; // 34 high with quiet words, as the weeks of Reports
  onPress?: () => void; // shows the records behind the number
  spokenLabel?: string;
  testID?: string;
};

const nothing = () => undefined;

// Label, bar and number in one line. With large text the label stands above the bar.
export function BarRow({
  label,
  value,
  max,
  icon: Icon,
  tone = "grey",
  valueText,
  small = false,
  onPress,
  spokenLabel,
  testID,
}: BarRowProps) {
  const press = usePressOnce(onPress ?? nothing);
  const { large } = useTextSize();
  const [ink] = tones[tone];
  const shown = valueText ?? String(value);
  const spoken = spokenLabel ?? `${label}, ${valueText ?? `${value} of ${max}`}`;

  const inside = (
    <>
      <View style={[styles.name, !large && styles.nameBeside]}>
        {Icon ? <Icon size={size.metaIcon + space.xxs} color={ink} strokeWidth={stroke.icon} style={keepsSize} /> : null}
        <Text style={[styles.label, small && styles.labelSmall]}>{label}</Text>
      </View>
      <View style={[styles.measure, !large && styles.measureBeside]}>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${Math.min(100, percentOf(value, max))}%`, backgroundColor: ink }]} />
        </View>
        <Text style={[styles.value, small && styles.valueSmall]}>{shown}</Text>
      </View>
    </>
  );

  const look = [styles.row, small && styles.rowSmall, large && styles.stacked];
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={spoken} testID={testID} style={look}>
        {inside}
      </View>
    );
  }
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      testID={testID}
      style={({ pressed }) => [look, styles.touch, pressed && styles.pressed]}
    >
      {inside}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: size.onOffHeight + space.xxs, // 38 in the design
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
  },
  rowSmall: { minHeight: size.onOffHeight - space.xxs }, // 34 in the design
  labelSmall: text.note,
  valueSmall: { ...text.label, minWidth: size.fieldIcon },
  stacked: { flexDirection: "column", alignItems: "stretch", gap: space.xs, paddingVertical: space.snug },
  touch: { minHeight: size.touch },
  pressed: { backgroundColor: color.soft },
  name: { flexDirection: "row", alignItems: "center", gap: space.snug },
  nameBeside: { width: size.stateCircle }, // 104 in the design
  label: { ...text.noteStrong, color: color.ink, flexShrink: 1 },
  measure: { flexDirection: "row", alignItems: "center", gap: space.near },
  measureBeside: { flex: 1, minWidth: 0 },
  track: {
    flex: 1,
    height: size.bar,
    overflow: "hidden",
    backgroundColor: color.soft,
    borderTopRightRadius: radius.bubbleCorner,
    borderBottomRightRadius: radius.bubbleCorner,
  },
  fill: {
    height: "100%",
    borderTopRightRadius: radius.bubbleCorner,
    borderBottomRightRadius: radius.bubbleCorner,
  },
  value: {
    ...text.cardTitle,
    minWidth: size.countBadge + space.xs, // 26 in the design
    color: color.ink,
    textAlign: "right",
  },
});
