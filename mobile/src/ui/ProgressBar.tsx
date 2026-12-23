import { StyleSheet, View } from "react-native";
import type { Tone } from "./IconBox";
import { color, radius, size, space, tone } from "./theme";

// Whole percent of the way. 0 when there is nothing to divide by; more than 100 is allowed (a budget).
export function percentOf(value: number, max: number): number {
  const part = (value / max) * 100;
  return max > 0 && Number.isFinite(part) ? Math.max(0, Math.round(part)) : 0;
}

export type ProgressBarProps = {
  value: number;
  max: number;
  spokenLabel: string; // what it measures: "Phoenix Tower"
  valueText?: string; // spoken instead of the percent: "2 of 4 steps"
  of?: Tone; // grey draws the bar in ink
  thick?: boolean; // 16 instead of 12
  decorative?: boolean; // inside a row that already says the number
};

// How far something is. The number also stands as a word near the bar.
export function ProgressBar({
  value,
  max,
  spokenLabel,
  valueText,
  of = "grey",
  thick = false,
  decorative = false,
}: ProgressBarProps) {
  const percent = percentOf(value, max);
  const drawn = Math.min(100, percent);
  const fill = <View style={[styles.fill, { width: `${drawn}%`, backgroundColor: tone[of][0] }]} />;
  const look = [styles.track, thick && styles.thick];
  if (decorative) {
    return (
      <View aria-hidden style={look}>
        {fill}
      </View>
    );
  }
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={spokenLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={drawn}
      aria-valuetext={valueText ?? `${percent}%`}
      style={look}
    >
      {fill}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: space.md, // 12 in the design
    overflow: "hidden",
    backgroundColor: color.soft,
    borderTopRightRadius: radius.bubbleCorner,
    borderBottomRightRadius: radius.bubbleCorner,
  },
  thick: { height: size.bar },
  fill: {
    height: "100%",
    borderTopRightRadius: radius.bubbleCorner,
    borderBottomRightRadius: radius.bubbleCorner,
  },
});
