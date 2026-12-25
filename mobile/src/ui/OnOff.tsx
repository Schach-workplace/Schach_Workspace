import { Pressable, StyleSheet, Text, View } from "react-native";
import { spokenField } from "./Field";
import { icons, type AppIcon } from "./icons";
import { border, color, keepsSize, radius,size, space, stroke, text } from "./theme";

export type OnOffProps = {
  label: string;
  detail?: string; // what it means now: "We can hear you" or "Others will not hear you"
  value: boolean;
  onChange: (value: boolean) => void;
  icon?: AppIcon;
  inCard?: boolean; // between the rows of a card: same edge and same grey icon as they have
  busy?: boolean; // the change is being saved: a second tap does nothing
};

// A switch with the word On or Off beside it. The whole row can be pressed.
export function OnOff({ label, detail, value, onChange, icon: Icon, inCard = false, busy = false }: OnOffProps) {
  const Check = icons.check;
  return (
    <Pressable
      onPress={() => {
        if (!busy) onChange(!value);
      }}
      accessibilityRole="switch"
      accessibilityLabel={spokenField(label, detail)}
      aria-checked={value}
      aria-busy={busy}
      style={({ pressed }) => [styles.row, inCard && styles.inCard, pressed && !busy && styles.pressed]}
    >
      {Icon ? (
        <Icon
          size={inCard ? size.fieldIcon : size.icon}
          color={inCard ? color.sub : color.ink}
          strokeWidth={stroke.icon}
          style={keepsSize}
        />
      ) : null}
      <View style={styles.words}>
        <Text style={styles.label}>{label}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
      <Text style={styles.word}>{value ? "On" : "Off"}</Text>
      <View style={[styles.track, value && styles.trackOn]}>
        <View style={[styles.knob, value && styles.knobOn]}>
          {value ? <Check size={size.metaIcon} color={color.ink} strokeWidth={stroke.tick} /> : null}
        </View>
      </View>
    </Pressable>
  );
}

const EDGE = space.xs - 1; // 3 between the knob and the edge
const KNOB = size.onOffHeight - 2 * (border.control + EDGE); // 26

const styles = StyleSheet.create({
  row: {
    minHeight: size.switchRow,
    paddingHorizontal: space.lg,
    paddingVertical: space.snug,
    borderBottomWidth: border.line,
    borderBottomColor: color.line,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  inCard: { paddingHorizontal: space.wide },
  pressed: { backgroundColor: color.soft },
  words: { flex: 1, minWidth: 0 },
  label: { ...text.rowTitle, color: color.ink },
  detail: { ...text.meta, color: color.sub },
  word: { ...text.rowTitleHeavy, color: color.ink },
  track: {
    width: size.onOffWidth,
    height: size.onOffHeight,
    padding: EDGE,
    borderRadius: radius.pill,
    borderWidth: border.control,
    borderColor: color.control,
    backgroundColor: color.card,
    flexDirection: "row",
    justifyContent: "flex-start",
  },
  trackOn: { borderColor: color.ink, backgroundColor: color.ink, justifyContent: "flex-end" },
  knob: {
    width: KNOB,
    height: KNOB,
    borderRadius: radius.pill,
    backgroundColor: color.control,
    alignItems: "center",
    justifyContent: "center",
  },
  knobOn: { backgroundColor: color.white },
});
