import { Pressable, StyleSheet, Text, View } from "react-native";
import { usePressOnce } from "./Button";
import { IconBox, type Tone } from "./IconBox";
import { icons, type AppIcon } from "./icons";
import { border, color, size, space, stroke, text } from "./theme";

export type TimelineItem = {
  id: string;
  title: string; // what happened: "Expense approved"
  person?: string;
  time?: string; // "Tue 22 Dec, 4:05 pm"
  detail?: string; // reason or note
  icon?: AppIcon;
  of?: Tone;
  onPress?: () => void;
};

export type TimelineProps = { items: readonly TimelineItem[] };

// Steps or events, in the order in which they are given.
export function Timeline({ items }: TimelineProps) {
  if (items.length === 0) return null;
  return (
    <View style={styles.list}>
      {items.map((item, at) => (
        <TimelineStep key={item.id} item={item} last={at === items.length - 1} />
      ))}
    </View>
  );
}

const nothing = () => undefined;

function TimelineStep({ item, last }: { item: TimelineItem; last: boolean }) {
  const { title, person, time, detail, icon = icons.history, of, onPress } = item;
  const press = usePressOnce(onPress ?? nothing);
  const who = [person, time].filter(Boolean).join(", ");
  const spoken = [title, who, detail].filter(Boolean).join(", ");

  const inside = (
    <>
      <View aria-hidden style={styles.marks}>
        <IconBox icon={icon} of={of} box={size.messageBadge} />
        {last ? null : <View style={styles.line} />}
      </View>
      <View style={[styles.words, !last && styles.space]}>
        <Text style={styles.title}>{title}</Text>
        {who ? <Text style={styles.who}>{who}</Text> : null}
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
      {onPress ? (
        <View aria-hidden style={styles.arrow}>
          <icons.open size={size.fieldIcon} color={color.sub} strokeWidth={stroke.icon} />
        </View>
      ) : null}
    </>
  );

  if (!onPress) {
    return (
      <View accessible accessibilityLabel={spoken} style={styles.step}>
        {inside}
      </View>
    );
  }
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      style={({ pressed }) => [styles.step, pressed && styles.pressed]}
    >
      {inside}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { padding: space.lg, backgroundColor: color.card },
  step: { minHeight: size.touch, flexDirection: "row", gap: space.md },
  pressed: { backgroundColor: color.soft },
  marks: { alignItems: "center" },
  line: { flex: 1, width: border.control, marginVertical: space.xs, backgroundColor: color.line },
  words: { flex: 1, minWidth: 0, gap: space.xxs },
  space: { paddingBottom: space.xl },
  title: { ...text.rowTitle, color: color.ink },
  who: { ...text.meta, color: color.sub },
  detail: { ...text.note, color: color.ink },
  arrow: { paddingTop: space.near },
});
