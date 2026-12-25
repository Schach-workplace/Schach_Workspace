import { useState } from "react";
import { Image, StyleSheet, Text, View, type ImageSourcePropType } from "react-native";
import { browserFit } from "./textFit";
import { avatar, border, color, font, initialsSize, size } from "./theme";
import { useTextSize } from "./useMotion";

export type Person = { id: string; name: string; photo?: ImageSourcePropType | null };

// page: white and grey pages. bar: charcoal top bar. call: a call and its tiles.
export type AvatarPlace = "page" | "bar" | "call";

export type AvatarProps = {
  person: Person;
  size?: number; // from `avatar` in the theme
  presence?: "online" | "offline";
  on?: AvatarPlace;
  decorative?: boolean; // the name stands beside it, so the screen reader skips the picture
};

const LOOK: Record<AvatarPlace, { fill: string; ink: string; edge: string }> = {
  page: { fill: color.soft, ink: color.ink, edge: color.card },
  bar: { fill: color.barRaised, ink: color.onBar, edge: color.bar },
  call: { fill: color.sub, ink: color.white, edge: color.bar },
};
// Sizes that only calls use
const CALL_SIZES: readonly number[] = [
  avatar.callSmall,
  avatar.callTile,
  avatar.ended,
  avatar.incoming,
  avatar.call,
];

// The circle does not grow with the text, so the letters stop before they touch its edge.
// At 1.25 two wide letters (MW) fill 86% of the circle, at 1.5 they would leave it
const LARGEST_LETTERS = 1.25;

export function initials(name: string): string {
  const all = name.trim().split(/\s+/).filter(Boolean);
  // "Farah Khan (guest)" is FK: a word in brackets gives no letter, unless there is nothing else
  const spoken = all.filter((word) => /^[\p{L}\p{N}]/u.test(word));
  const words = spoken.length ? spoken : all;
  const ends = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return ends.map((word) => [...(word ?? "")][0]?.toLocaleUpperCase() ?? "").join("") || "?";
}

// Screens often make a new source object on every render. This stays the same for the same picture.
export const photoKey = (photo: ImageSourcePropType) => JSON.stringify(photo);

export function Avatar({ person, size: box = avatar.people, presence, on, decorative = false }: AvatarProps) {
  const [broken, setBroken] = useState<string | null>(null);
  const { scale } = useTextSize();
  const look = LOOK[on ?? (CALL_SIZES.includes(box) ? "call" : "page")];
  const { name, photo } = person;
  const key = photo ? photoKey(photo) : null;
  const online = presence === "online";
  const letters = initialsSize(box) * browserFit(scale, LARGEST_LETTERS);
  // The dot sits on the edge of the circle, at half past four
  const corner = Math.round(box * 0.146 - size.presence / 2);
  const circle = { width: box, height: box, borderRadius: box / 2 };

  return (
    <View
      {...(decorative
        ? { "aria-hidden": true }
        : { accessible: true, accessibilityRole: "image" as const, accessibilityLabel: online ? `${name}, online` : name })}
      style={{ width: box, height: box, flexShrink: 0 }}
    >
      <View style={[styles.circle, circle, { backgroundColor: look.fill }]}>
        {photo && key !== broken ? (
          <Image source={photo} onError={() => setBroken(key)} style={circle} />
        ) : (
          <Text
            maxFontSizeMultiplier={LARGEST_LETTERS}
            style={[styles.letters, { color: look.ink, fontSize: letters, lineHeight: Math.round(letters * 1.25) }]}
          >
            {initials(name)}
          </Text>
        )}
      </View>
      {online ? <View style={[styles.dot, { right: corner, bottom: corner, borderColor: look.edge }]} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  letters: { fontFamily: font.heavy },
  dot: {
    position: "absolute",
    width: size.presence,
    height: size.presence,
    borderRadius: size.presence / 2,
    borderWidth: border.control,
    backgroundColor: color.online,
  },
});
