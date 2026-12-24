// The two large round buttons of a call that rings. They stand only on this screen.
import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { usePressOnce } from "../../../ui/Button";
import type { AppIcon } from "../../../ui/icons";
import { color, motion, size, space, stroke, text, tone } from "../../../ui/theme";
import { useReduceMotion } from "../../../ui/useMotion";

export type AnswerButtonProps = {
  icon: AppIcon;
  label: string; // "Decline", "Answer", "Join"
  spokenLabel: string; // starts with the visible word: "Answer voice call"
  onPress: () => void;
  answer?: boolean; // green, and the icon shakes. Otherwise red
  busy?: boolean; // this one is on its way
  blocked?: boolean; // the other one is on its way
  testID?: string;
};

export function AnswerButton({ icon: Icon, label, spokenLabel, onPress, answer = false, busy = false, blocked = false, testID }: AnswerButtonProps) {
  const press = usePressOnce(onPress, busy || blocked);
  const [fill, pressedFill] = answer ? [color.answer, tone.green[0]] : [color.hangUp, color.danger];
  const icon = <Icon size={size.answerIcon} color={color.white} strokeWidth={stroke.icon} />;
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={spokenLabel}
      aria-busy={busy}
      testID={testID}
      style={styles.button}
    >
      {({ pressed }) => (
        <>
          <View style={[styles.circle, { backgroundColor: pressed ? pressedFill : fill }]}>
            {busy ? <ActivityIndicator size="large" color={color.white} /> : answer ? <Shaking>{icon}</Shaking> : icon}
          </View>
          <Text style={styles.word}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

function Shaking({ children }: { children: ReactNode }) {
  const reduceMotion = useReduceMotion();
  const [turn] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduceMotion) return;
    const loop = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: motion.shake,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      turn.setValue(0);
    };
  }, [reduceMotion, turn]);
  const rotate = turn.interpolate({
    inputRange: [0, 0.2, 0.4, 0.6, 0.8, 1],
    outputRange: ["0deg", "-14deg", "12deg", "-8deg", "6deg", "0deg"],
  });
  return <Animated.View style={{ transform: [{ rotate }] }}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  button: { alignItems: "center", gap: space.near, flexShrink: 1 },
  circle: {
    width: size.answer,
    height: size.answer,
    borderRadius: size.answer / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  word: { ...text.callAnswer, color: color.white, textAlign: "center" },
});
