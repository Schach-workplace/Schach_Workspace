import { StyleSheet, Text, View } from "react-native";
import { statusLook, type StatusName } from "./StatusBox";
import { size, space, stroke, text, tone } from "./theme";

export type StatusWordProps = {
  of: StatusName;
  withIcon?: boolean; // where no StatusBox stands beside it, so that the shape is not lost
  large?: boolean; // 17 instead of 15: above the amount of an expense
};

export function StatusWord({ of, withIcon = false, large = false }: StatusWordProps) {
  const { icon: Icon, tone: name, label } = statusLook[of];
  const [ink] = tone[name];
  const word = <Text style={[large ? text.rowTitle : text.metaStrong, styles.word, { color: ink }]}>{label}</Text>;
  if (!withIcon) return word;
  return (
    <View style={styles.pair}>
      <View aria-hidden>
        <Icon size={large ? size.fieldIcon : size.metaIcon} color={ink} strokeWidth={stroke.icon} />
      </View>
      {word}
    </View>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: "row", alignItems: "center", gap: space.snug, flexShrink: 1 },
  word: { flexShrink: 1 },
});
