import { Pressable, StyleSheet, Text, View } from "react-native";
import { border, color, messageShadow, radius, space, text } from "../../../ui/theme";
import { useTextSize } from "../../../ui/useMotion";
import { SKIN_TONES, withSkin, type SkinTone } from "./emojiData";

export type SkinRowProps = {
  chosen: SkinTone;
  onChoose: (tone: SkinTone) => void;
  onClose: () => void; // a tap beside the card
};

const TOP = 104; // under the search and the tabs of the drawer

// The six skin colours as a card over the list. The choice counts for all hands and people
export function SkinRow({ chosen, onChoose, onClose }: SkinRowProps) {
  const { large } = useTextSize();
  return (
    <View accessibilityViewIsModal style={StyleSheet.absoluteFill}>
      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close skin colours"
        style={StyleSheet.absoluteFill}
      />
      <View testID="emoji-skin" style={[styles.card, large && styles.cardLarge]}>
        <Text accessibilityRole="header" style={styles.title}>
          Choose a skin colour
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Skin colour" style={styles.row}>
          {SKIN_TONES.map(({ tone, name }) => (
            <Pressable
              key={name}
              onPress={() => onChoose(tone)}
              accessibilityRole="radio"
              accessibilityLabel={name}
              aria-checked={tone === chosen}
              style={({ pressed }) => [
                styles.key,
                large && styles.keyLarge,
                tone === chosen && styles.chosen,
                pressed && styles.pressed,
              ]}
            >
              <Text style={text.emojiSkin}>{withSkin("✋", tone)}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: "absolute",
    top: TOP,
    left: space.near,
    right: space.near,
    paddingTop: space.md,
    paddingHorizontal: space.sm,
    paddingBottom: space.sm,
    gap: space.sm,
    borderRadius: radius.callTile,
    borderWidth: border.line,
    borderColor: color.onBarSub,
    backgroundColor: color.card,
    ...messageShadow,
  },
  cardLarge: { top: space.sm }, // two lines of hands need the room
  title: { ...text.label, color: color.ink, paddingHorizontal: space.xs },
  row: { flexDirection: "row", flexWrap: "wrap" },
  key: {
    width: `${100 / SKIN_TONES.length}%`,
    minHeight: 56,
    borderRadius: radius.tile,
    borderWidth: 3,
    borderColor: color.card,
    alignItems: "center",
    justifyContent: "center",
  },
  keyLarge: { width: "33.333%" },
  chosen: { borderColor: color.ink },
  pressed: { backgroundColor: color.soft },
});
