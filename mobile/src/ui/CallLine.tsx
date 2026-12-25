import { Pressable, StyleSheet, Text, View } from "react-native";
import { usePressOnce } from "./Button";
import type { AppIcon } from "./icons";
import { color, keepsSize, size, space, stroke, text } from "./theme";

export type CallLineProps = {
  icon: AppIcon; // icons.call, icons.cameraOn, icons.meetings
  title: string; // "Podium drawings review"
  text?: string; // "You are still in this meeting"
  actionLabel: string; // Return, Join or Move here
  onAction: () => void;
};

// Orange line under the top bar while a call runs. The whole line is the button.
export function CallLine({ icon: Icon, title, text: second, actionLabel, onAction }: CallLineProps) {
  const press = usePressOnce(onAction);
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={[actionLabel, title, second].filter(Boolean).join(", ")}
      style={({ pressed }) => [styles.line, pressed && styles.pressed]}
    >
      <Icon size={size.icon} color={color.onOrange} strokeWidth={stroke.icon} style={keepsSize} />
      <View style={styles.words}>
        <Text style={styles.title}>{title}</Text>
        {second ? <Text style={styles.second}>{second}</Text> : null}
      </View>
      <Text style={styles.title}>{actionLabel}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: {
    minHeight: size.floating, // 52 in the design
    paddingVertical: space.xs,
    paddingHorizontal: space.lg,
    backgroundColor: color.orange,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.near,
  },
  pressed: { backgroundColor: color.orangePressed },
  // 160: with large text the action goes under the words
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  title: { ...text.rowTitle, color: color.onOrange },
  second: { ...text.meta, color: color.onOrange },
});
