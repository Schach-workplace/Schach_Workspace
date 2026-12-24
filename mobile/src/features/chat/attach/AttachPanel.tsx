import { useEffect, useState } from "react";
import { Animated, Easing, Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePressOnce } from "../../../ui/Button";
import { color, motion, radius, size, space, stroke, text } from "../../../ui/theme";
import { useReduceMotion, useTextSize } from "../../../ui/useMotion";
import { tilesFor, type Tile, type TileActions } from "./tiles";

export type AttachPanelProps = { actions: TileActions };

const NEXT_TILE = 35; // each tile comes this much later than the one before

// What can go into the chat, as a white panel right under the message box
export function AttachPanel({ actions }: AttachPanelProps) {
  const { bottom } = useSafeAreaInsets();
  const { large } = useTextSize();
  // It stands in the place of the keyboard
  useEffect(() => Keyboard.dismiss(), []);
  return (
    <View style={[styles.under, { paddingBottom: Math.max(bottom, space.block) }]}>
      <View testID="attach-panel" accessibilityLabel="Add to the chat" style={styles.panel}>
        {tilesFor(actions).map((tile, index) => (
          <PanelTile key={tile.id} tile={tile} index={index} large={large} onPress={actions[tile.id] ?? nothing} />
        ))}
      </View>
    </View>
  );
}

const nothing = () => undefined;
type PanelTileProps = { tile: Tile; index: number; large: boolean; onPress: () => void };

function PanelTile({ tile, index, large, onPress }: PanelTileProps) {
  const press = usePressOnce(onPress);
  const reduceMotion = useReduceMotion();
  const [pop] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduceMotion) {
      pop.setValue(1);
      return;
    }
    const move = Animated.timing(pop, {
      toValue: 1,
      duration: motion.drop,
      delay: index * NEXT_TILE,
      easing: Easing.bezier(...motion.arrive),
      useNativeDriver: Platform.OS !== "web",
    });
    move.start();
    return () => move.stop();
  }, [reduceMotion, pop, index]);
  const Icon = tile.icon;
  return (
    <Animated.View
      style={[
        styles.place,
        large && styles.placeLarge,
        {
          opacity: pop,
          transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [motion.popFrom, 1] }) }],
        },
      ]}
    >
      <Pressable
        onPress={press}
        accessibilityRole="button"
        accessibilityLabel={tile.word}
        testID={`attach-${tile.id}`}
        style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
      >
        <View style={styles.circle}>
          <Icon size={size.topBarIcon} color={color.white} strokeWidth={stroke.icon} />
        </View>
        <Text style={styles.word}>{tile.word}</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  under: { paddingHorizontal: space.sm, backgroundColor: color.bar },
  panel: {
    flexDirection: "row",
    flexWrap: "wrap",
    rowGap: space.sm,
    paddingTop: space.wide,
    paddingHorizontal: space.snug,
    paddingBottom: space.md,
    borderRadius: radius.card,
    backgroundColor: color.card,
  },
  place: { width: "25%", paddingHorizontal: space.xxs },
  placeLarge: { width: "50%" },
  tile: { minHeight: 82, alignItems: "center", gap: space.snug, borderRadius: radius.field },
  pressed: { backgroundColor: color.soft },
  circle: {
    width: size.floating,
    height: size.floating,
    borderRadius: radius.pill,
    backgroundColor: color.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  word: { ...text.metaStrong, color: color.ink, textAlign: "center" },
});
