import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { icons } from "../../../ui/icons";
import { color, size, space, stroke, text } from "../../../ui/theme";

export type ReadOnlyLineProps = {
  text: string; // the reason, from readOnlyText in logic/conversationRights.ts
};

// Stands in the place of the message box when this person cannot write here.
export function ReadOnlyLine({ text: reason }: ReadOnlyLineProps) {
  const { bottom } = useSafeAreaInsets();
  const Lock = icons.lock;
  return (
    <View style={[styles.line, { paddingBottom: Math.max(bottom, space.block) }]} testID="message-read-only">
      <Lock size={size.buttonIcon} color={color.onBarSub} strokeWidth={stroke.icon} />
      <Text style={styles.words}>{reason}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.near,
    paddingTop: space.lg,
    paddingHorizontal: space.lg,
    backgroundColor: color.bar,
  },
  words: { ...text.note, flex: 1, color: color.onBar },
});
