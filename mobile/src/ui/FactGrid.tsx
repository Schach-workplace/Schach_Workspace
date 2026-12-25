import { StyleSheet, Text, View } from "react-native";
import type { AppIcon } from "./icons";
import { color, keepsSize, size, space, stroke, text, tone } from "./theme";
import { useTextSize } from "./useMotion";

export type Fact = {
  icon: AppIcon;
  label: string; // "Due 20 Dec", "Owner"
  value: string; // "3 days late", "Dev Kulkarni"
  late?: boolean; // red. The value says it too
};

export type FactGridProps = { facts: readonly Fact[] };

// Facts in two columns, in one column with large text.
export function FactGrid({ facts }: FactGridProps) {
  const { large } = useTextSize();
  const columns = large ? 1 : 2;
  const lines: Fact[][] = [];
  for (let at = 0; at < facts.length; at += columns) lines.push(facts.slice(at, at + columns));
  return (
    <View style={styles.grid}>
      {lines.map((line) => (
        <View key={line[0]?.label} style={styles.line}>
          {line.map(({ icon: Icon, label, value, late = false }) => (
            <View key={label} accessible accessibilityLabel={`${label}, ${value}`} style={styles.fact}>
              <Icon size={size.fieldIcon} color={late ? tone.red[0] : color.sub} strokeWidth={stroke.icon} style={keepsSize} />
              <View style={styles.words}>
                <Text style={styles.label}>{label}</Text>
                <Text style={[styles.value, late && styles.late]}>{value}</Text>
              </View>
            </View>
          ))}
          {line.length < columns ? <View style={styles.empty} /> : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: space.xxs },
  line: { flexDirection: "row", gap: space.md },
  fact: { flex: 1, minWidth: 0, minHeight: size.floating, flexDirection: "row", alignItems: "center", gap: space.near },
  empty: { flex: 1 },
  words: { flex: 1, minWidth: 0 },
  label: { ...text.meta, color: color.sub },
  value: { ...text.rowTitle, color: color.ink },
  late: { color: tone.red[0] },
});
