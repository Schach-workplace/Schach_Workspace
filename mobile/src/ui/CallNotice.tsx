import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { AppIcon } from "./icons";
import { border, color, keepsSize, motion,noticeShadow, radius, size, space, stay, stroke, text } from "./theme";
import { useReduceMotion, useTextSize } from "./useMotion";

export type CallNoticeData = {
  id: string; // one id for one thing that is true: "mic-off", "weak-network"
  icon: AppIcon;
  text: string;
  action?: { label: string; onPress: () => void };
  stays?: boolean; // weak network, an error: shown as long as it is in the list
  busy?: boolean; // connecting again: the sign turns
};

// The queue. The first one is shown, the others wait. The newest comes first; after its 5 seconds the one
// before it follows. A notice that stays is covered by a newer one for 5 seconds and then comes back.
// `notices` holds what is true now, oldest first. `gone` holds the ids that had their time.
export const noticeQueue = <T extends { id: string }>(notices: readonly T[], gone: readonly string[]): T[] =>
  notices.filter((notice) => !gone.includes(notice.id)).reverse();

export type CallNoticeProps = {
  notices: readonly CallNoticeData[]; // everything that is true now, newest last
  low?: boolean; // near the edge: a group and a voice call. Otherwise it stands above the name on the video
};

// Floats over the lower part of the video and never changes its size. Put it in the same View as the video,
// after it, and keep it there also without a notice: then the screen reader tells every new one.
export function CallNotice({ notices, low = false }: CallNoticeProps) {
  const reduceMotion = useReduceMotion();
  const { scale } = useTextSize();
  const [gone, setGone] = useState<readonly string[]>([]);

  // A thing that ended may happen again, and then it is told again
  const stillTrue = gone.filter((id) => notices.some((notice) => notice.id === id));
  if (stillTrue.length !== gone.length) setGone(stillTrue);

  const now = noticeQueue(notices, gone).at(0);
  const id = now?.id;
  const stays = now?.stays ?? false;
  const words = now?.text;

  useEffect(() => {
    if (!id || stays) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    const start = (wait: number) => {
      if (live) timer = setTimeout(() => setGone((ids) => [...ids, id]), wait);
    };
    // Android: "Time to take action" in the settings of the phone, as in Message.tsx
    if (Platform.OS === "android")
      AccessibilityInfo.getRecommendedTimeoutMillis(stay.callNotice).then(start, () => start(stay.callNotice));
    else start(stay.callNotice);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id, stays]);

  // iPhones know no live region
  useEffect(() => {
    if (words && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(words);
  }, [id, words]);

  // Above the name on the video, also when large text makes that name higher. 54 at normal size
  const overName = border.callTile + space.sm + space.xs * 2 + text.metaStrong.lineHeight * scale + space.wide;
  return (
    <View
      pointerEvents="box-none"
      accessibilityLiveRegion="polite"
      testID="call-notice"
      style={[styles.place, { bottom: low ? space.wide : overName }]}
    >
      {now ? <Notice key={now.id} notice={now} reduceMotion={reduceMotion} /> : null}
    </View>
  );
}

function Notice({ notice, reduceMotion }: { notice: CallNoticeData; reduceMotion: boolean }) {
  const { large } = useTextSize();
  const [arrived] = useState(() => new Animated.Value(reduceMotion ? 1 : 0));
  useEffect(() => {
    if (reduceMotion) {
      arrived.setValue(1);
      return;
    }
    const drop = Animated.timing(arrived, {
      toValue: 1,
      duration: motion.drop,
      easing: Easing.bezier(...motion.arrive),
      useNativeDriver: true,
    });
    drop.start();
    return () => drop.stop();
  }, [arrived, reduceMotion]);

  const { icon: Icon, action } = notice;
  const from = arrived.interpolate({ inputRange: [0, 1], outputRange: [motion.dropFrom, 0] });
  return (
    <Animated.View
      style={[styles.notice, large && styles.noticeLarge, { opacity: arrived, transform: [{ translateY: from }] }]}
    >
      <View style={[styles.told, !large && styles.toldBeside]}>
        {notice.busy && !reduceMotion ? (
          <ActivityIndicator size="small" color={color.white} />
        ) : (
          <Icon size={size.fieldIcon} color={color.white} strokeWidth={stroke.icon} style={keepsSize} />
        )}
        <Text style={styles.words}>{notice.text}</Text>
      </View>
      {action ? (
        <Pressable onPress={action.onPress} accessibilityRole="button" style={styles.action}>
          <Text style={styles.actionWord}>{action.label}</Text>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // 22 from the edge of the phone: the video begins at 12, the notice 10 inside of it
  place: { position: "absolute", left: space.md + space.near, right: space.md + space.near, zIndex: 6 },
  notice: {
    minHeight: size.notice,
    paddingVertical: space.xxs,
    paddingLeft: space.wide,
    paddingRight: space.xs,
    borderRadius: radius.card,
    backgroundColor: color.notice,
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
    ...noticeShadow,
  },
  // The action goes under the words, so that no word is broken
  noticeLarge: { flexDirection: "column", alignItems: "stretch", gap: 0, paddingVertical: space.sm },
  told: { flexDirection: "row", alignItems: "center", gap: space.near },
  toldBeside: { flex: 1 },
  words: { ...text.label, flex: 1, color: color.white },
  action: {
    minHeight: space.block * 2, // 48
    alignSelf: "flex-end",
    justifyContent: "center",
    paddingHorizontal: space.md,
  },
  actionWord: { ...text.label, color: color.white, textDecorationLine: "underline" },
});
