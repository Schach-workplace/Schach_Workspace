import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { stripText, type StripKind, type StripText } from "../features/shell/connection";
import { TextButton } from "./TextButton";
import { icons, type AppIcon } from "./icons";
import { color, motion, radius, size, space, stroke, text } from "./theme";
import { useReduceMotion, useTextSize } from "./useMotion";

type ShownKind = Exclude<StripKind, "none">;

const ICON: Record<ShownKind, AppIcon> = {
  off: icons.offline,
  noSignal: icons.noSignal,
  wifiNoInternet: icons.wifiNoInternet,
  slow: icons.approval, // hourglass
  trying: icons.working,
  back: icons.online,
};

export type ConnectionStripProps = {
  state: StripKind; // none: nothing is drawn
  savedAt?: number | null; // time of the saved data on this page: "Showing 4:05 pm data."
  onAction?: (kind: "settings" | "tryAgain") => void;
  server?: true; // with "off": the phone is connected, but Workplace does not answer
  workKept?: boolean; // something really waits on this phone
  onOpenKept?: () => void; // a tap on the words shows what waits
  chat?: boolean; // in a chat: "Messages will wait."
};

const words = ({ state, server, savedAt, workKept, chat }: ConnectionStripProps): StripText | null =>
  stripText(
    { kind: state, server },
    { platform: Platform.OS === "ios" ? "ios" : "android", now: Date.now(), savedAt, workKept, chat },
  );

// Several pages lie on top of each other and each has its strip. What was said last is kept here,
// outside of them, so that a change is said once and a newly opened page does not say it again.
let said: string | null = null;

// One line under the top bar that says how the internet is. It stays until the network is back.
export function ConnectionStrip(props: ConnectionStripProps) {
  const { state, onAction, workKept, onOpenKept } = props;
  const reduceMotion = useReduceMotion();
  const shown = words(props);
  const title = shown?.title ?? null;
  const sentence = shown ? [shown.title, shown.detail].filter(Boolean).join(". ") : "";

  useEffect(() => {
    if (title === said) return;
    said = title;
    if (title) AccessibilityInfo.announceForAccessibility(sentence);
  }, [title, sentence]);

  if (!shown || state === "none") return null;
  return (
    <Card
      key={shown.title}
      state={state}
      shown={shown}
      onAction={onAction}
      onOpenKept={workKept ? onOpenKept : undefined}
      still={reduceMotion}
    />
  );
}

type CardProps = {
  state: ShownKind;
  shown: StripText;
  onAction: ConnectionStripProps["onAction"];
  onOpenKept: ConnectionStripProps["onOpenKept"];
  still: boolean;
};

function Card({ state, shown, onAction, onOpenKept, still }: CardProps) {
  const { large } = useTextSize();
  const [opacity] = useState(() => new Animated.Value(still ? 1 : 0));
  const { action } = shown;
  const back = state === "back";
  const words = (
    <>
      <Text style={styles.title}>{shown.title}</Text>
      {shown.detail ? <Text style={[styles.detail, back && styles.backDetail]}>{shown.detail}</Text> : null}
    </>
  );

  useEffect(() => {
    const fade = Animated.timing(opacity, { toValue: 1, duration: motion.fade, useNativeDriver: true });
    fade.start();
    return () => fade.stop();
  }, [opacity]);

  return (
    <View style={styles.under}>
      <Animated.View style={[styles.strip, large && styles.stripLarge, back && styles.back, { opacity }]}>
        <Mark icon={ICON[state]} turns={state === "trying" && !still} />
        {onOpenKept ? (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Shows what waits on this phone"
            onPress={onOpenKept}
            style={[styles.words, styles.wordsOpen]}
          >
            {words}
          </Pressable>
        ) : (
          <View accessible style={styles.words}>
            {words}
          </View>
        )}
        {action && onAction ? (
          <TextButton
            label={action.label}
            spokenLabel={action.kind === "settings" ? "Open internet settings" : undefined}
            onPress={() => onAction(action.kind)}
            onDark
            style={[styles.action, large && styles.actionLarge]}
          />
        ) : null}
      </Animated.View>
    </View>
  );
}

function Mark({ icon: Icon, turns }: { icon: AppIcon; turns: boolean }) {
  const [turn] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!turns) return;
    const loop = Animated.loop(
      Animated.timing(turn, { toValue: 1, duration: motion.spin, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => {
      loop.stop();
      turn.setValue(0);
    };
  }, [turn, turns]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <Icon size={size.icon} color={color.onBar} strokeWidth={stroke.icon} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  under: { backgroundColor: color.bar },
  strip: {
    minHeight: size.strip,
    marginHorizontal: space.md,
    marginBottom: space.sm,
    paddingVertical: space.xs,
    paddingLeft: space.md,
    paddingRight: space.xs,
    borderRadius: radius.tile,
    backgroundColor: color.barRaised,
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
  },
  stripLarge: { flexWrap: "wrap" },
  back: { backgroundColor: color.answer },
  words: { flex: 1, minWidth: 0 },
  wordsOpen: { minHeight: size.touch, justifyContent: "center" },
  title: { ...text.label, color: color.onBar },
  detail: { ...text.meta, color: color.messageDetail },
  backDetail: { color: color.onBar },
  action: { paddingHorizontal: space.near },
  // Large text: the button goes under the words, starting where they start
  actionLarge: { width: "100%", justifyContent: "flex-start", paddingLeft: size.icon + space.near },
});
