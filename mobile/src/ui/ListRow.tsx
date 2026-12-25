import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { usePressOnce } from "./Button";
import { icons } from "./icons";
import { border, color, size, space, stroke, text } from "./theme";
import { useTextSize } from "./useMotion";

export type ListRowProps = {
  title: string;
  lead?: ReactNode; // StatusBox, IconBox or Avatar. It is silent: say its status or "online" in spokenLabel
  second?: ReactNode; // words, or StatusWord and Meta side by side
  trail?: ReactNode; // to read, inside the row, instead of the arrow. Words are underlined: "Decide", "View"
  end?: ReactNode; // to press, beside the row, instead of the arrow: Join, a menu
  onPress?: () => void; // without it the row only shows something
  spokenLabel?: string; // one sentence: title, status, date, person. Without it the phone reads the words in order
  chosen?: boolean; // the row that is chosen now, in a list of choices: grey
  look?: "tight" | "roomy"; // tight: late work on Home, 68 high. roomy: a request, with a larger title
  first?: boolean; // the first row of a list has a line above it
  testID?: string;
};

const nothing = () => undefined;

// One record in a list. The row is one thing to press; only `end` has a press of its own.
export function ListRow({ title, lead, second, trail, end, onPress, spokenLabel, chosen = false, look, first = false, testID }: ListRowProps) {
  const press = usePressOnce(onPress ?? nothing);
  const { large } = useTextSize();
  // Large words leave no room beside them, so the button moves under the row
  const below = large && !!end;

  const inside = (
    <>
      {lead ? <View aria-hidden>{lead}</View> : null}
      <View style={[styles.words, look === "tight" && styles.tightWords]}>
        <Text style={[styles.title, look === "roomy" && styles.roomyTitle]}>{title}</Text>
        {typeof second === "string" ? (
          <Text style={styles.secondWords}>{second}</Text>
        ) : second ? (
          <View style={styles.second}>{second}</View>
        ) : null}
      </View>
      {typeof trail === "string" ? (
        <Text style={styles.trailWord}>{trail}</Text>
      ) : trail ? (
        <View style={styles.trail}>{trail}</View>
      ) : onPress && !end ? (
        <View aria-hidden>
          <icons.open size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
        </View>
      ) : null}
    </>
  );

  return (
    <View style={[styles.row, first && styles.first, chosen && styles.chosen, below && styles.stacked]}>
      {onPress ? (
        <Pressable
          onPress={press}
          accessibilityRole="button"
          accessibilityLabel={spokenLabel}
          testID={testID}
          style={({ pressed }) => [styles.main, look && styles[look], !below && styles.wide, pressed && styles.pressed]}
        >
          {inside}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={spokenLabel} testID={testID} style={[styles.main, look && styles[look], !below && styles.wide]}>
          {inside}
        </View>
      )}
      {end ? <View style={[styles.end, below && styles.endBelow]}>{end}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: color.card,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
  },
  first: { borderTopWidth: border.line, borderTopColor: color.line },
  chosen: { backgroundColor: color.soft },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  main: {
    minHeight: size.row - border.line, // 72 together with the line below
    paddingVertical: space.md,
    paddingLeft: space.lg,
    paddingRight: space.md,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  // 68 together with the line below
  tight: { minHeight: size.row - space.xs - border.line,paddingVertical: space.near, paddingRight: space.wide },
  tightWords: { gap: 0 },
  roomy: { paddingVertical: space.lg, paddingRight: space.lg },
  wide: { flex: 1 },
  pressed: { backgroundColor: color.soft },
  words: { flex: 1, minWidth: 0, gap: space.xs },
  title: { ...text.rowTitle, color: color.ink },
  roomyTitle: text.workTitle,
  second: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.wide, rowGap: space.xxs },
  secondWords: { ...text.meta, color: color.sub },
  trail: { maxWidth: "45%", alignItems: "flex-end" },
  trailWord: { ...text.label, maxWidth: "45%", color: color.ink, textDecorationLine: "underline" },
  end: {
    minWidth: size.touch,
    minHeight: size.touch,
    marginRight: space.md,
    alignItems: "center",
    justifyContent: "center",
  },
  endBelow: { alignSelf: "flex-end", marginBottom: space.md },
});
