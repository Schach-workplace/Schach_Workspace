import { Pressable, StyleSheet, Text, View } from "react-native";
import { usePressOnce } from "../../../ui/Button";
import { border, color, font, radius, space, text } from "../../../ui/theme";

export type Reaction = { emoji: string; count: number; mine?: boolean };

export type ReactionSignProps = {
  reactions: readonly Reaction[];
  onPress?: () => void; // opens the reactions of the message
};

const nothing = () => undefined;
// The signs are 28 high. Android takes no tap outside of the message, so the rest of the 44 lies above them
const TAP = { top: space.lg, bottom: space.near, left: space.near, right: space.near };

// Small signs at the lower edge of a bubble. One person alone needs no number. My own reaction has a dark
// edge and a bold number, and the screen reader says it.
export function ReactionSign({ reactions, onPress }: ReactionSignProps) {
  const press = usePressOnce(onPress ?? nothing);
  const shown = reactions.filter((reaction) => reaction.count > 0);
  if (!shown.length) return null;
  const spoken = shown.map(({ emoji, count, mine }) => `${emoji} ${count}${mine ? ", also from you" : ""}`).join(", ");
  const label = `Reactions: ${spoken}`;
  const signs = shown.map(({ emoji, count, mine }) => (
    <View key={emoji} style={[styles.sign, mine && styles.mine]}>
      <Text style={[styles.words, mine && styles.wordsMine]}>{count > 1 ? `${emoji} ${count}` : emoji}</Text>
    </View>
  ));
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={label} style={styles.all}>
        {signs}
      </View>
    );
  }
  return (
    <Pressable
      onPress={press}
      hitSlop={TAP}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.all, pressed && styles.pressed]}
    >
      {signs}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  all: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
    marginTop: -space.snug, // over the edge of the bubble
    marginHorizontal: space.near,
  },
  pressed: { opacity: 0.7 },
  sign: {
    minWidth: space.xxl + space.xxs, // 30 in the design
    paddingVertical: space.xxs,
    paddingHorizontal: space.sm,
    borderWidth: border.line,
    borderColor: color.line,
    borderRadius: radius.tile,
    backgroundColor: color.card,
    alignItems: "center",
  },
  mine: { borderColor: color.ink },
  words: { ...text.note, color: color.ink },
  wordsMine: { fontFamily: font.bold },
});
