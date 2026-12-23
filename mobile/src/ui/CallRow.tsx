import { Children, isValidElement, type ReactNode } from "react";
import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { color, size, space } from "./theme";

// Width of "Present" at normal text size, the longest single word under a control.
// Two words ("Video off") wrap, one word cannot.
const LONGEST_WORD = 50;

// True when a word would break in the middle if all controls shared the width of the phone.
export const callRowScrolls = (width: number, controls: number, textScale: number): boolean =>
  controls > 0 && (width - space.snug * 2) / controls < LONGEST_WORD * textScale;

export type CallRowProps = {
  children: ReactNode; // each child is one control (no fragments). The last one is EndCall
};

// One row under the video, down to the edge of the phone. With large text the controls scroll sideways
// and the red one stays in its place, so nobody has to look for it.
export function CallRow({ children }: CallRowProps) {
  const { width, fontScale } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const controls = Children.toArray(children);
  const keyOf = (child: ReactNode, index: number) => (isValidElement(child) && child.key) || index;
  const row = [styles.row, { paddingBottom: Math.max(space.xxl, bottom) }];

  if (!callRowScrolls(width, controls.length, fontScale)) {
    return (
      <View style={row}>
        {controls.map((child, index) => (
          <View key={keyOf(child, index)} style={styles.share}>
            {child}
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={row}>
      <ScrollView horizontal style={styles.scroll} contentContainerStyle={styles.scrollContent} persistentScrollbar>
        {controls.slice(0, -1).map((child, index) => (
          <View key={keyOf(child, index)} style={styles.own}>
            {child}
          </View>
        ))}
      </ScrollView>
      <View style={styles.own}>{controls.at(-1)}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingHorizontal: space.snug,
    paddingTop: space.wide,
    backgroundColor: color.bar,
  },
  share: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: "space-between", paddingBottom: space.sm },
  own: { minWidth: size.callButton + space.sm, paddingHorizontal: space.snug },
});
