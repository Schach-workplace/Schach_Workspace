// M8-T04.3: the middle of a voice call: picture, name, the waves while the person speaks, and the time.
import { useEffect, useState } from "react";
import { Animated, Easing, ScrollView, StyleSheet, Text, View } from "react-native";
import { Avatar } from "../../../ui/Avatar";
import { Button } from "../../../ui/Button";
import { CallCircles, type CallPerson } from "../../../ui/CallerCard";
import { icons } from "../../../ui/icons";
import { avatar, color, motion, size, space, stroke, text } from "../../../ui/theme";
import { useReduceMotion } from "../../../ui/useMotion";
import { firstName } from "../parts/callTime";

export type VoiceStageProps = {
  person: CallPerson;
  /** "4:12". "" until the time is known. */
  clock: string;
  speaking?: boolean;
  /** The microphone of the other person is off. */
  muted?: boolean;
  /** Left out: this server cannot ask. */
  onAskUnmute?: () => void;
  /** The network of the other person is weak. */
  weakNetwork?: boolean;
  /** My own connection is lost and comes back. */
  reconnecting?: boolean;
};

const WAVES = [14, 26, 38, 22, 34, 40, 28, 18, 32, 20];

export function VoiceStage({
  person,
  clock,
  speaking = false,
  muted = false,
  onAskUnmute,
  weakNetwork = false,
  reconnecting = false,
}: VoiceStageProps) {
  const heard = speaking && !muted && !reconnecting;
  return (
    <ScrollView style={reconnecting && styles.weak} contentContainerStyle={styles.stage}>
      <View aria-hidden testID={heard ? "voice-speaking" : undefined}>
        {heard ? <CallCircles box={avatar.call} count={2} time={motion.ringSmall} /> : null}
        <Avatar person={person} size={avatar.call} />
      </View>
      <Text accessibilityRole="header" style={styles.name}>
        {person.name}
      </Text>
      {muted ? (
        <View style={styles.muted}>
          <View style={styles.line}>
            <icons.micOff size={size.fieldIcon} color={color.white} strokeWidth={stroke.icon} />
            <Text style={styles.mutedWords}>{firstName(person.name)}’s microphone is off</Text>
          </View>
          {onAskUnmute ? <Button kind="onDark" icon={icons.micOn} label="Ask to unmute" onPress={onAskUnmute} style={styles.ask} testID="call-ask-unmute" /> : null}
        </View>
      ) : reconnecting ? null : (
        <View aria-hidden style={styles.waves}>
          {WAVES.map((height, index) => (
            <Wave key={index} height={height} index={index} moves={heard} />
          ))}
        </View>
      )}
      {weakNetwork && !reconnecting ? (
        <View style={styles.line}>
          <icons.noSignal size={size.metaIcon} color={color.onBarSub} strokeWidth={stroke.icon} />
          <Text style={styles.weakWords}>{firstName(person.name)} has a weak network</Text>
        </View>
      ) : null}
      {clock ? <Text style={styles.clock}>{clock}</Text> : null}
    </ScrollView>
  );
}

function Wave({ height, index, moves }: { height: number; index: number; moves: boolean }) {
  const still = useReduceMotion() || !moves;
  const [scale] = useState(() => new Animated.Value(0.25));
  useEffect(() => {
    if (still) {
      scale.setValue(moves ? 1 : 0.25);
      return;
    }
    const half = (toValue: number) =>
      Animated.timing(scale, {
        toValue,
        duration: motion.wave + 130 * (index % 4),
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      });
    const loop = Animated.loop(Animated.sequence([half(1), half(0.25)]));
    const start = setTimeout(() => loop.start(), 70 * index);
    return () => {
      clearTimeout(start);
      loop.stop();
    };
  }, [scale, still, moves, index]);
  return <Animated.View style={[styles.wave, { height, transform: [{ scaleY: scale }] }]} />;
}

const styles = StyleSheet.create({
  stage: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: space.lg, paddingHorizontal: space.xl, paddingVertical: space.block },
  weak: { opacity: 0.45 },
  name: { ...text.callName, marginTop: space.block, color: color.white, textAlign: "center" },
  waves: { height: size.touch - space.xs, flexDirection: "row", alignItems: "center", gap: space.xs + 1 },
  wave: { width: space.xs + 1, borderRadius: space.xs, backgroundColor: color.white },
  muted: { alignItems: "center", gap: space.lg },
  ask: { alignSelf: "center" },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm },
  mutedWords: { ...text.workTitle, flexShrink: 1, color: color.white },
  weakWords: { ...text.meta, flexShrink: 1, color: color.onBarSub },
  clock: { ...text.detailName, color: color.white, fontVariant: ["tabular-nums"] },
});
