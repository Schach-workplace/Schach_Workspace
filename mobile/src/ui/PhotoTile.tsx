import { useState } from "react";
import { Image, type ImageSource } from "expo-image";
import { Pressable, StyleSheet, Text, View, type ImageSourcePropType } from "react-native";
import { photoKey } from "./Avatar";
import { usePressOnce } from "./Button";
import { icons } from "./icons";
import { border, color, radius, size, space, stroke, text } from "./theme";

export type PhotoTileProps = {
  source: ImageSourcePropType;
  spokenLabel: string; // "Receipt, photo 1"
  onPress?: () => void;
  onRemove?: () => void;
  chosen?: number; // only where photos are chosen: its place in the order, 0 when it is not chosen
  box?: number; // width and height. Without it the tile fills its column and stays square
  testID?: string;
};

const nothing = () => undefined;

export function PhotoTile({ source, spokenLabel, onPress, onRemove, chosen, box, testID }: PhotoTileProps) {
  const [broken, setBroken] = useState<string | null>(null);
  const open = usePressOnce(onPress ?? nothing);
  const remove = usePressOnce(onRemove ?? nothing);
  const key = photoKey(source);
  const failed = key === broken;
  const place = chosen !== undefined && chosen > 0 ? chosen : null;
  const label = [spokenLabel, failed && "cannot be shown", place && `chosen, number ${place}`].filter(Boolean).join(", ");

  const inside = (
    <>
      {failed ? (
        <View style={styles.empty}>
          <icons.picture size={size.icon} color={color.sub} strokeWidth={stroke.icon} />
        </View>
      ) : (
        <Image source={source as ImageSource} contentFit="cover" cachePolicy="memory" onError={() => setBroken(key)} style={styles.photo} />
      )}
      {place ? (
        <View pointerEvents="none" style={styles.frame}>
          <View style={styles.number}>
            <Text style={styles.numberWord}>{place}</Text>
          </View>
        </View>
      ) : null}
    </>
  );

  return (
    <View style={[styles.tile, box === undefined ? styles.fill : { width: box, height: box }]}>
      {onPress ? (
        <Pressable
          onPress={open}
          accessibilityRole="button"
          accessibilityLabel={label}
          aria-selected={chosen === undefined ? undefined : place !== null}
          testID={testID}
          style={({ pressed }) => [styles.photo, pressed && styles.pressed]}
        >
          {inside}
        </Pressable>
      ) : (
        <View accessible accessibilityRole="image" accessibilityLabel={label} testID={testID} style={styles.photo}>
          {inside}
        </View>
      )}
      {onRemove ? (
        <Pressable
          onPress={remove}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${spokenLabel}`}
          style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
        >
          <View style={styles.removeMark}>
            <icons.close size={size.buttonIcon} color={color.white} strokeWidth={stroke.icon} />
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

const MARK = size.tickBox + space.xxs; // 32 in the design

const styles = StyleSheet.create({
  tile: { minWidth: size.touch, minHeight: size.touch, backgroundColor: color.soft, overflow: "hidden" },
  fill: { width: "100%", aspectRatio: 1 },
  photo: { width: "100%", height: "100%" },
  pressed: { opacity: 0.7 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center" },
  frame: {
    ...StyleSheet.absoluteFill,
    padding: space.xs,
    borderWidth: border.callTile + border.line, // 5 in the design
    borderColor: color.ink,
    alignItems: "flex-end",
  },
  number: {
    minWidth: MARK,
    minHeight: MARK,
    paddingHorizontal: space.xs,
    borderRadius: radius.pill,
    borderWidth: border.control,
    borderColor: color.ink,
    backgroundColor: color.orange,
    alignItems: "center",
    justifyContent: "center",
  },
  numberWord: { ...text.rowTitleHeavy, color: color.onOrange },
  remove: {
    position: "absolute",
    top: 0,
    right: 0,
    minWidth: size.touch,
    minHeight: size.touch,
    alignItems: "center",
    justifyContent: "center",
  },
  removeMark: {
    width: MARK,
    height: MARK,
    borderRadius: radius.pill,
    borderWidth: border.control,
    borderColor: color.white,
    backgroundColor: color.ink,
    alignItems: "center",
    justifyContent: "center",
  },
});
