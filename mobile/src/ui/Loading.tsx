import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { color, space, text } from "./theme";

export type LoadingProps = {
  label: string; // what is loading: "Loading your tasks"
};

// A page or a part of a page is loading.
export function Loading({ label }: LoadingProps) {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      style={styles.page}
    >
      <ActivityIndicator size="large" color={color.ink} />
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: space.xxl, gap: space.wide },
  label: { ...text.label, color: color.sub, textAlign: "center" },
});
