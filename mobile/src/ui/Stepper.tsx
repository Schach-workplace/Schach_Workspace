import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChoiceSwitch } from "./ChoiceSwitch";
import { icons } from "./icons";
import { color, radius, size, space, stroke, text } from "./theme";

export type StepperProps = {
  label: string; // stands under the number: "working hours"
  value: number;
  min?: number;
  max?: number;
  step?: number;
  presets?: readonly { label: string; value: number; spokenLabel?: string }[]; // "2 h", "4 h", "8 h"
  onChange: (value: number) => void;
  lessLabel?: string; // spoken: "Less time"
  moreLabel?: string; // spoken: "More time"
};

// 0.1 + 0.2 must not become 0.30000000000000004
const tidy = (value: number) => Number(value.toFixed(4));

// A number with minus and plus, and ready values below.
export function Stepper({
  label,
  value,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  step = 1,
  presets,
  onChange,
  lessLabel = `Less, ${label}`,
  moreLabel = `More, ${label}`,
}: StepperProps) {
  // The buttons are never grey. At the end of the range a sentence says why nothing changes
  const [limit, setLimit] = useState<"min" | "max" | null>(null);
  const change = (by: number) => {
    const next = Math.min(Math.max(tidy(value + by), min), max);
    setLimit(next === value ? (by < 0 ? "min" : "max") : null);
    if (next !== value) onChange(next);
  };
  const Less = icons.less;
  const More = icons.add;
  return (
    <View style={styles.all}>
      <View style={styles.row}>
        <Pressable
          onPress={() => change(-step)}
          accessibilityRole="button"
          accessibilityLabel={lessLabel}
          style={({ pressed }) => [styles.round, pressed && styles.pressed]}
        >
          <Less size={size.topBarIcon} color={color.ink} strokeWidth={stroke.icon} />
        </Pressable>
        <View accessible accessibilityLiveRegion="polite" accessibilityLabel={`${value} ${label}`} style={styles.middle}>
          <Text style={styles.number}>{value}</Text>
          <Text style={styles.unit}>{label}</Text>
        </View>
        <Pressable
          onPress={() => change(step)}
          accessibilityRole="button"
          accessibilityLabel={moreLabel}
          style={({ pressed }) => [styles.round, pressed && styles.pressed]}
        >
          <More size={size.topBarIcon} color={color.ink} strokeWidth={stroke.icon} />
        </Pressable>
      </View>
      {limit ? (
        <Text accessibilityLiveRegion="polite" style={styles.limit}>
          {limit === "min" ? `${min} is the smallest number here.` : `${max} is the largest number here.`}
        </Text>
      ) : null}
      {presets?.length ? (
        <ChoiceSwitch
          label={label}
          options={presets.map((one) => ({
            value: String(one.value),
            label: one.label,
            spokenLabel: one.spokenLabel,
          }))}
          value={String(value)}
          onChange={(next) => {
            setLimit(null);
            onChange(Number(next));
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  all: { gap: space.lg },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xl + space.xxs },
  round: {
    width: size.quickAction, // 60 in the design
    height: size.quickAction,
    borderRadius: radius.pill,
    backgroundColor: color.soft,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { backgroundColor: color.line },
  middle: { minWidth: 130, flexShrink: 1, alignItems: "center" },
  number: { ...text.stepperNumber, color: color.ink, textAlign: "center" },
  unit: { ...text.note, color: color.sub, textAlign: "center" },
  limit: { ...text.noteStrong, color: color.ink, textAlign: "center" },
});
