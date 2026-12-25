import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { icons } from "./icons";
import { color, keepsSize, radius,size, space, stroke, text, tone } from "./theme";

// checking: the phone has not answered yet. on: the microphone runs. blocked: the phone does not allow it.
export type MicState = "checking" | "on" | "off" | "blocked";

export type MicLevelProps = {
  level: number; // 0 (silent) to 1 (very loud), measured. Never a made-up value
  state: MicState;
};

const BARS = 5;
const HEARD = 0.08; // less than this is the noise of a quiet room

// Shows how loud the microphone hears the person. The words say the same as the bars.
export function MicLevel({ level, state }: MicLevelProps) {
  const now = state === "on" && Number.isFinite(level) ? Math.min(Math.max(level, 0), 1) : 0;
  // Once heard, the words stay. They must not change with every breath
  const [heard, setHeard] = useState(false);
  if (state === "on" && !heard && now >= HEARD) setHeard(true);
  if (state !== "on" && heard) setHeard(false);

  const words = {
    checking: "Checking the microphone",
    on: heard ? "We can hear you" : "Say something. We cannot hear you yet.",
    off: "Others will not hear you",
    blocked: "The phone does not allow the microphone",
  }[state];
  const filled = now >= HEARD ? Math.max(Math.round(now * BARS), 1) : 0;
  const Icon = state === "off" || state === "blocked" ? icons.micOff : icons.micOn;
  const tint = state === "blocked" ? tone.red[0] : color.ink;
  return (
    <View style={styles.row}>
      <Icon size={size.icon} color={tint} strokeWidth={stroke.icon} style={keepsSize} />
      <Text accessibilityLiveRegion="polite" style={[styles.words, { color: tint }]}>
        {words}
      </Text>
      {state === "on" ? (
        <View
          testID="mic-bars"
          aria-hidden // the words say it; a number that jumps helps nobody
          style={styles.bars}
        >
          {Array.from({ length: BARS }, (_, at) => (
            <View
              key={at}
              testID={at < filled ? "mic-bar-on" : "mic-bar"}
              style={[styles.bar, { height: space.sm + at * space.xs }, at < filled && styles.loud]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: size.touch, flexDirection: "row", alignItems: "center", gap: space.md },
  words: { ...text.meta, flex: 1 },
  bars: { flexDirection: "row", alignItems: "flex-end", gap: space.xs },
  bar: { width: space.snug, borderRadius: radius.pill, backgroundColor: color.track },
  loud: { backgroundColor: color.ink },
});
