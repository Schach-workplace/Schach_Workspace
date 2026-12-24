import { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { typingLabel } from "../../../../shared/communication/presence";
import { border, color, motion, radius, space } from "../../ui/theme";
import { useReduceMotion } from "../../ui/useMotion";

export type TypingBubbleProps = { typists: readonly string[] };

// Three dots at the end of the chat while somebody writes
export function TypingBubble({ typists }: TypingBubbleProps) {
  if (!typists.length) return null;
  return (
    <View
      accessible
      accessibilityLabel={typingLabel(typists).replace("…", "")}
      accessibilityLiveRegion="polite"
      testID="chat-typing"
      style={styles.bubble}
    >
      {[0, 1, 2].map((place) => (
        <Dot key={place} place={place} />
      ))}
    </View>
  );
}

function Dot({ place }: { place: number }) {
  const still = useReduceMotion();
  const [light] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (still) return;
    const part = (toValue: number) =>
      Animated.timing(light, { toValue, duration: motion.typing / 2, easing: Easing.ease, useNativeDriver: true });
    const loop = Animated.sequence([
      Animated.delay(place * motion.typingStep),
      Animated.loop(Animated.sequence([part(FAINT), part(1)])),
    ]);
    loop.start();
    return () => {
      loop.stop();
      light.setValue(1);
    };
  }, [light, place, still]);
  return <Animated.View style={[styles.dot, { opacity: light }]} />;
}

const FAINT = 0.3;
// 9 in the design. Not in the theme yet: size.typingDot
const DOT = 9;

const styles = StyleSheet.create({
  bubble: {
    alignSelf: "flex-start",
    flexDirection: "row",
    gap: space.snug,
    marginTop: space.near,
    paddingVertical: space.wide,
    paddingHorizontal: space.lg,
    borderWidth: border.control,
    borderColor: color.line,
    borderRadius: radius.card,
    borderBottomLeftRadius: radius.bubbleCorner,
    backgroundColor: color.card,
  },
  dot: { width: DOT, height: DOT, borderRadius: radius.pill, backgroundColor: color.sub },
});
