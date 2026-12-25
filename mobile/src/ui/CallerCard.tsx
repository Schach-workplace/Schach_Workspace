import { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, Text, View, type ImageSourcePropType } from "react-native";
import { Avatar } from "./Avatar";
import { icons, type AppIcon } from "./icons";
import { avatar, border, color, keepsSize, motion,size, space, stroke, text } from "./theme";
import { useReduceMotion } from "./useMotion";

export type CallPerson = { id: string; name: string; photo?: ImageSourcePropType | null };

// ringing: I call somebody. incoming: somebody calls me. ended: the call is over or did not happen.
export type CallerCardKind = "ringing" | "incoming" | "ended";

export type CallerCardProps = {
  person: CallPerson; // for a group: the name of the chat
  state: string; // "Ringing", "Incoming voice call", "Aditi did not answer"
  detail?: string; // ringing: "Voice call", above the picture. ended: the sentence under the state
  kind?: CallerCardKind;
  icon?: AppIcon; // phone or camera beside the words, or what happened, on the picture
  problem?: boolean; // ended: it did not go as wanted, the small sign is red
  group?: boolean; // a building instead of initials
};

const PICTURE: Record<CallerCardKind, number> = {
  ringing: avatar.call,
  incoming: avatar.incoming,
  ended: avatar.ended,
};
const CIRCLES = 3;

// Who is calling and what happens now. The space above and the buttons below belong to the screen.
export function CallerCard({
  person,
  state,
  detail,
  kind = "ringing",
  icon: Icon,
  problem = false,
  group = false,
}: CallerCardProps) {
  const box = PICTURE[kind];
  const picture = (
    <View aria-hidden>
      {kind === "ended" ? null : <CallCircles box={box} count={CIRCLES} time={motion.ring} />}
      {group ? (
        <View style={[styles.group, { width: box, height: box, borderRadius: box / 2 }]}>
          <icons.place size={Math.round(box * 0.515)} color={color.white} strokeWidth={stroke.icon} />
        </View>
      ) : (
        <Avatar person={person} size={box} />
      )}
      {kind === "ended" && Icon ? (
        <View style={[styles.sign, { backgroundColor: problem ? color.hangUp : color.barRaised }]}>
          <Icon size={size.callIcon} color={color.white} strokeWidth={stroke.icon} />
        </View>
      ) : null}
    </View>
  );

  if (kind === "ended") {
    return (
      <View style={styles.card}>
        {picture}
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.endedState}>
          {state}
        </Text>
        {detail ? <Text style={styles.endedDetail}>{detail}</Text> : null}
      </View>
    );
  }
  if (kind === "incoming") {
    return (
      <View style={styles.card}>
        {picture}
        <Text accessibilityRole="header" style={[styles.name, styles.incomingName]}>
          {person.name}
        </Text>
        <View style={styles.line}>
          {Icon ? <Icon size={size.fieldIcon} color={color.messageDetail} strokeWidth={stroke.icon} style={keepsSize} /> : null}
          <Text accessibilityLiveRegion="polite" style={styles.incomingState}>
            {state}
          </Text>
        </View>
        {detail ? <Text style={styles.incomingState}>{detail}</Text> : null}
      </View>
    );
  }
  return (
    <View style={styles.card}>
      {detail ? (
        <View style={[styles.line, styles.ringingDetail]}>
          {Icon ? <Icon size={size.buttonIcon} color={color.white} strokeWidth={stroke.icon} style={keepsSize} /> : null}
          <Text style={styles.ringingDetailWords}>{detail}</Text>
        </View>
      ) : null}
      {picture}
      <Text accessibilityRole="header" style={[styles.name, styles.ringingName]}>
        {person.name}
      </Text>
      <View style={styles.ringingLine}>
        <Text accessibilityLiveRegion="polite" style={styles.ringingState}>
          {state}
        </Text>
        <WaitingDots />
      </View>
    </View>
  );
}

// A value that runs from 0 to 1 again and again. Each circle and dot starts a little later than the one before.
function useLoop(time: number, wait: number, easing: (value: number) => number) {
  const [value] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(value, { toValue: 1, duration: time, easing, useNativeDriver: true }));
    const start = setTimeout(() => loop.start(), wait);
    return () => {
      clearTimeout(start);
      loop.stop();
    };
  }, [value, time, wait, easing]);
  return value;
}

const circleEase = Easing.out(Easing.ease);

export type CallCirclesProps = { box: number; count: number; time: number };

// Circles that grow out of the picture while it rings, also on a video tile. Nothing with reduced motion.
export function CallCircles({ box, count, time }: CallCirclesProps) {
  const reduceMotion = useReduceMotion();
  if (reduceMotion) return null;
  return Array.from({ length: count }, (_, index) => (
    <Circle key={index} box={box} time={time} wait={(time / count) * index} />
  ));
}

function Circle({ box, time, wait }: { box: number; time: number; wait: number }) {
  const grow = useLoop(time, wait, circleEase);
  return (
    <Animated.View
      style={[
        styles.circle,
        {
          width: box,
          height: box,
          borderRadius: box / 2,
          opacity: grow.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }),
          transform: [{ scale: grow.interpolate({ inputRange: [0, 1], outputRange: [1, 1.75] }) }],
        },
      ]}
    />
  );
}

function WaitingDots() {
  const reduceMotion = useReduceMotion();
  return (
    <View aria-hidden style={styles.dots}>
      {[0, 1, 2].map((index) =>
        reduceMotion ? <View key={index} style={styles.dot} /> : <Dot key={index} wait={index * motion.typingStep} />,
      )}
    </View>
  );
}

function Dot({ wait }: { wait: number }) {
  const jump = useLoop(motion.typing, wait, Easing.linear);
  const inputRange = [0, 0.3, 0.6, 1];
  return (
    <Animated.View
      style={[
        styles.dot,
        {
          opacity: jump.interpolate({ inputRange, outputRange: [0.3, 1, 0.3, 0.3] }),
          transform: [{ translateY: jump.interpolate({ inputRange, outputRange: [0, -5, 0, 0] }) }],
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  card: { alignItems: "center", alignSelf: "stretch" },
  group: { backgroundColor: color.sub, alignItems: "center", justifyContent: "center" },
  circle: { position: "absolute", top: 0, left: 0, backgroundColor: color.onBarSub },
  // 48 inside its edge, half beside the picture
  sign: {
    position: "absolute",
    right: -space.xl,
    bottom: -space.md,
    width: avatar.request + border.callTile * 2,
    height: avatar.request + border.callTile * 2,
    borderRadius: (avatar.request + border.callTile * 2) / 2,
    borderWidth: border.callTile,
    borderColor: color.bar,
    alignItems: "center",
    justifyContent: "center",
  },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm },
  name: { ...text.callerName, color: color.white, textAlign: "center" },

  ringingDetail: { marginBottom: space.xxl * 2 },
  ringingDetailWords: { ...text.rowTitle, flexShrink: 1, color: color.white, textAlign: "center" },
  ringingName: { marginTop: space.xxl + space.snug, marginBottom: space.snug },
  ringingLine: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.snug },
  ringingState: { ...text.callStatus, flexShrink: 1, color: color.white, textAlign: "center" },
  dots: { flexDirection: "row", gap: space.xs },
  dot: { width: space.snug, height: space.snug, borderRadius: space.snug / 2, backgroundColor: color.white },

  incomingName: { marginTop: space.xxl * 2 + space.snug, marginBottom: space.sm },
  incomingState: { ...text.lead, flexShrink: 1, color: color.messageDetail, textAlign: "center" },

  endedState: {
    ...text.stateTitle,
    marginTop: space.xxl,
    marginBottom: space.sm,
    color: color.white,
    textAlign: "center",
  },
  endedDetail: { ...text.lead, maxWidth: 310, color: color.onBarSub, textAlign: "center" },
});
