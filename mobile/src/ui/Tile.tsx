import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { usePressOnce } from "./Button";
import { IconBox, type Tone } from "./IconBox";
import type { AppIcon } from "./icons";
import { border, color, keepsSize, radius,size, space, stroke, text } from "./theme";

// number: a number with its name (KPIs). page: icon and word in one line (More).
// action: icon above a word, something to do here (Add photo, Raise hand).
export type TileKind = "number" | "page" | "action";

export type TileProps = {
  label: string;
  value?: string | number;
  detail?: string; // "In 6 active projects"
  icon?: AppIcon;
  onPress?: () => void;
  of?: Tone; // colour of the icon box of a number
  kind?: TileKind; // number when there is a value, page when there is none
  spokenLabel?: string;
  small?: boolean; // a number without a second line, as on Reports
  style?: StyleProp<ViewStyle>; // position only, such as flex: 1 in a line of two
  testID?: string;
};

const nothing = () => undefined;
const amountRoom = (value?: string | number) => {
  const { length } = String(value ?? "");
  return length > 6 ? Math.max(13 / length, 1) : undefined;
};

export function Tile({
  label,
  value,
  detail,
  icon: Icon,
  onPress,
  of = "grey",
  kind = value === undefined ? "page" : "number",
  spokenLabel,
  small = false,
  style,
  testID,
}: TileProps) {
  const press = usePressOnce(onPress ?? nothing);
  const spoken = spokenLabel ?? [label, value, detail].filter((part) => part !== undefined && part !== "").join(", ");

  const inside =
    kind === "number" ? (
      <>
        <View style={styles.top}>
          <Text
            // An amount is one long word. It is drawn at twice the size of other text, so it stays the largest also when
            // it grows only as far as the tile is wide (13 characters on a phone of 360). Otherwise it breaks in two
            maxFontSizeMultiplier={amountRoom(value)} // check-ui-ok
            style={[styles.value, small && styles.valueSmall]}
          >
            {value}
          </Text>
          {Icon ? <IconBox icon={Icon} of={of} box={size.messageBadge} /> : null}
        </View>
        <View>
          <Text style={styles.label}>{label}</Text>
          {detail ? <Text style={styles.detail}>{detail}</Text> : null}
        </View>
      </>
    ) : (
      <>
        {Icon ? (
          <Icon
            size={kind === "action" ? space.xxl : size.topBarIcon} // 28 and 25 in the design
            color={color.ink}
            strokeWidth={stroke.icon}
            style={keepsSize}
          />
        ) : null}
        <View style={kind === "page" && styles.pageWords}>
          <Text style={kind === "action" ? styles.actionWord : styles.pageLabel}>{label}</Text>
          {detail ? <Text style={[styles.detail, kind === "action" && styles.centred]}>{detail}</Text> : null}
        </View>
      </>
    );

  const look = [styles.tile, styles[kind], small && styles.small, style];
  if (!onPress) {
    return (
      <View accessible accessibilityLabel={spoken} testID={testID} style={look}>
        {inside}
      </View>
    );
  }
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      testID={testID}
      style={({ pressed }) => [look, pressed && styles.pressed]}
    >
      {inside}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    backgroundColor: color.card,
    borderWidth: border.control,
    borderColor: color.line,
    borderRadius: radius.tile,
  },
  number: {
    minHeight: size.row + size.messageBadge, // 112 in the design
    paddingVertical: space.near,
    paddingHorizontal: space.md,
    justifyContent: "space-between",
    gap: space.snug,
  },
  small: { minHeight: size.row + space.block }, // 96 in the design
  page: {
    minHeight: size.menuRow - space.xxs, // 58 in the design
    paddingVertical: space.snug,
    paddingLeft: space.md,
    paddingRight: space.sm,
    borderRadius: radius.field,
    flexDirection: "row",
    alignItems: "center",
    gap: space.near + border.line, // 11 in the design
  },
  action: {
    minHeight: size.tile,
    paddingVertical: space.near,
    paddingHorizontal: space.snug,
    borderColor: color.control,
    alignItems: "center",
    justifyContent: "center",
    gap: space.snug,
  },
  pressed: { backgroundColor: color.soft },
  top: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.xs },
  value: { ...text.tileNumber, color: color.ink, flexShrink: 1 },
  valueSmall: text.tileNumberSmall,
  label: { ...text.label, color: color.ink },
  pageLabel: { ...text.tileWord, color: color.ink },
  detail: { ...text.meta, color: color.sub },
  pageWords: { flex: 1, minWidth: 0 },
  actionWord: { ...text.metaStrong, color: color.ink, textAlign: "center" },
  centred: { textAlign: "center" },
});
