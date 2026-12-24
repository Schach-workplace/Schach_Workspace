import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet } from "react-native";
import { useActivity, type ActivityOptions } from "./features/chat/logic/useActivity";
import { Box, Text } from "./GluestackUI";
import { colors, metrics, space } from "./mobileTheme";

// T025: the open conversation's live line on mobile. The logic is in
// features/chat/logic/useActivity.ts; this is only the old view.

export function ConversationActivity(props: ActivityOptions) {
  const { names, peerId } = props;
  const { typists, typing, status } = useActivity(props);
  if (!typists.length && !status) return null;
  // This is the other person's presence, even while the transport is online.
  // Name them so "Offline" cannot be mistaken for a failed connection.
  const peerStatus = status && peerId ? `${names[peerId] || "Contact"} · ${status}` : "";
  const line = [peerStatus, typing].filter(Boolean).join(" · ");
  return (
    <Box accessibilityLiveRegion="polite" style={styles.activity}>
      {!!typists.length && <TypingDots />}
      <Text style={styles.label}>{line}</Text>
    </Box>
  );
}

function TypingDots() {
  const [progress] = useState(() => new Animated.Value(0));
  const [motion, setMotion] = useState(false);
  useEffect(() => {
    let live = true;
    let changed = false;
    const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", (reduce) => {
      changed = true;
      setMotion(!reduce);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (live && !changed) setMotion(!reduce);
    }).catch(() => {});
    return () => {
      live = false;
      listener.remove();
    };
  }, []);
  useEffect(() => {
    if (!motion) return;
    const animation = Animated.loop(Animated.timing(progress, {
      toValue: 1,
      duration: 1200,
      easing: Easing.linear,
      useNativeDriver: Platform.OS !== "web",
      isInteraction: false,
    }));
    animation.start();
    return () => {
      animation.stop();
      progress.setValue(0);
    };
  }, [motion, progress]);
  return (
    <Box testID="conversation-typing-indicator" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.bubble}>
      {[0, 1, 2].map((index) => {
        const start = 0.05 + index * 0.15;
        const inputRange = [0, start, start + 0.15, start + 0.32, 1];
        return (
          <Animated.View key={index} style={[styles.dot, motion && {
            opacity: progress.interpolate({ inputRange, outputRange: [0.55, 0.55, 1, 0.55, 0.55] }),
            transform: [{ translateY: progress.interpolate({ inputRange, outputRange: [0, 0, -3, 0, 0] }) }],
          }]} />
        );
      })}
    </Box>
  );
}

const styles = StyleSheet.create({
  activity: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.xs },
  label: { flexShrink: 1, fontSize: 12, color: colors.secondary },
  bubble: {
    flexDirection: "row", alignItems: "center", gap: space.xs,
    paddingHorizontal: space.md, paddingVertical: space.md, borderRadius: metrics.radius,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.secondary },
});
