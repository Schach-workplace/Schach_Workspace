import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { AppIcon } from "./icons";
import { color, size, space, stroke, text, tone } from "./theme";

export type MetaProps = {
  icon: AppIcon;
  children: ReactNode; // words only
  late?: boolean; // red. The words say it too: "3 days late"
};

// Small icon and words in the second line of a row: date, owner, amount.
export function Meta({ icon: Icon, children, late = false }: MetaProps) {
  const ink = late ? tone.red[0] : color.sub;
  return (
    <View style={styles.meta}>
      <View aria-hidden>
        <Icon size={size.metaIcon} color={ink} strokeWidth={stroke.icon} />
      </View>
      <Text style={[styles.words, { color: ink }]}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  meta: { flexDirection: "row", alignItems: "center", gap: space.snug, maxWidth: "100%" },
  words: { ...text.meta, flexShrink: 1 },
});
