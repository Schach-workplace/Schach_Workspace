import { useEffect, useReducer, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet } from "react-native";
import type { RealtimeConnection } from "../../shared/communication/realtime";
import { TypingEmitter, followDraftTyping, presenceLabel, typingLabel } from "../../shared/communication/presence";
import { readDraft, subscribeDraft, type DraftScope } from "./conversationDrafts";
import { Box, Text } from "./GluestackUI";
import { acquireRealtime } from "./realtime";
import { colors, metrics, space } from "./mobileTheme";

// T025: the open conversation's live line on mobile: who is typing there and,
// for a direct message, the other person's presence. Typing is sent from the
// composer's draft, so the composer itself needs no change. Without the v2
// socket (v1 fallback) nothing is shown or sent. Device activity is reported
// by the shared socket from the app state (see realtime.ts).

export function ConversationActivity({
  company,
  room,
  draftScope,
  names,
  peerId,
}: {
  company: string;
  room: string;
  draftScope: DraftScope;
  names: Record<string, string>;
  peerId?: string;
}) {
  const [connection, setConnection] = useState<RealtimeConnection | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const scope = useRef(draftScope);
  scope.current = draftScope;
  useEffect(() => {
    if (!room) return;
    const lease = acquireRealtime(company);
    if (!lease) return;
    const live = lease.connection;
    setConnection(live);
    const emitter = new TypingEmitter((target, state) => live.sendTyping(target, state));
    const leave = followDraftTyping(subscribeDraft, () => readDraft(scope.current).body, emitter, room);
    const offTyping = live.typing.onChange((changed) => {
      if (changed === room) refresh();
    });
    const offPresence = live.presence.onChange(refresh);
    // Shown only while the socket is open: a closed or v1 connection cannot
    // update it, so it is hidden rather than shown stale.
    const offStatus = live.onStatus(refresh);
    const unwatch = peerId ? live.watchPresence([peerId]) : () => {};
    return () => {
      leave();
      offTyping();
      offPresence();
      offStatus();
      unwatch();
      lease.release();
      setConnection(null);
    };
  }, [company, room, peerId]);
  if (!connection || connection.status !== "open") return null;
  const typists = connection.typing.typists(room).map((id) => names[id] || "Someone");
  const status = presenceLabel(peerId ? connection.presence.get(peerId) : undefined);
  if (!typists.length && !status) return null;
  // This is the other person's presence, even while the transport is online.
  // Name them so "Offline" cannot be mistaken for a failed connection.
  const peerStatus = status && peerId ? `${names[peerId] || "Contact"} · ${status}` : "";
  const line = [peerStatus, typingLabel(typists)].filter(Boolean).join(" · ");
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
