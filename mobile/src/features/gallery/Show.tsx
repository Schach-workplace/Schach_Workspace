import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { color, radius, space, text } from "../../ui/theme";
import { useTextSize } from "../../ui/useMotion";

const FILL = { card: color.card, page: color.page, bar: color.bar } as const;
type Ground = keyof typeof FILL;

export type PartProps = {
  name: string; // name of the component: "Button"
  children: ReactNode;
};

// One shared component with all its states
export function Part({ name, children }: PartProps) {
  return (
    <View style={styles.part}>
      <Text accessibilityRole="header" style={styles.name}>
        {name}
      </Text>
      {children}
    </View>
  );
}

export type StateProps = {
  id: string; // the test finds it as "gallery-<id>"
  label: string; // the state in words: "Busy"
  children: ReactNode;
  on?: Ground;
  wide?: boolean; // the part goes from edge to edge and has its own space at the sides
  row?: boolean; // several small parts side by side
};

export function State({ id, label, children, on = "card", wide = false, row = false }: StateProps) {
  return (
    <View style={styles.state}>
      <Text style={styles.label}>{label}</Text>
      <View
        testID={`gallery-${id}`}
        collapsable={false}
        style={[
          styles.ground,
          { backgroundColor: FILL[on] },
          !wide && styles.sides,
          on !== "card" && !wide && styles.ends,
          row && styles.row,
        ]}
      >
        {children}
      </View>
    </View>
  );
}

const NONE = { top: 0, right: 0, bottom: 0, left: 0 };

// A bar in the middle of this page has no status bar above it and no home bar below it
export function NoInsets({ children }: { children: ReactNode }) {
  return <SafeAreaInsetsContext.Provider value={NONE}>{children}</SafeAreaInsetsContext.Provider>;
}

export type FrameProps = { height: number; on?: Ground; children: ReactNode };

// A piece of a phone, for parts that float or fill a page. It grows with the text
export function Frame({ height, on = "page", children }: FrameProps) {
  const { scale } = useTextSize();
  return (
    <NoInsets>
      <View style={[styles.frame, { height: height * Math.max(scale, 1), backgroundColor: FILL[on] }]}>{children}</View>
    </NoInsets>
  );
}

const styles = StyleSheet.create({
  part: { paddingTop: space.xxl },
  name: { ...text.sheetTitle, color: color.ink, paddingHorizontal: space.lg },
  state: { paddingTop: space.lg },
  label: { ...text.meta, color: color.sub, paddingHorizontal: space.lg, paddingBottom: space.sm },
  ground: { gap: space.md },
  sides: { paddingHorizontal: space.lg },
  ends: { paddingVertical: space.lg },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center" },
  frame: { overflow: "hidden", borderRadius: radius.card },
});
