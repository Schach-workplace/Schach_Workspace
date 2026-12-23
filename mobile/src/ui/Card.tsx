import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { border, color, radius, space } from "./theme";

export type CardProps = {
  children: ReactNode;
  strong?: boolean; // dark edge: the card holds something to fill in or to decide
  flush?: boolean; // no space inside: rows go from edge to edge
  style?: StyleProp<ViewStyle>; // position only
  testID?: string;
};

export function Card({ children, strong = false, flush = false, style, testID }: CardProps) {
  return (
    <View testID={testID} style={[styles.card, strong && styles.strong, !flush && styles.inside, style]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: color.card,
    borderWidth: border.control,
    borderColor: color.line,
    borderRadius: radius.card,
    overflow: "hidden",
  },
  strong: { borderColor: color.control, borderRadius: radius.tile },
  inside: { padding: space.md, gap: space.md },
});
