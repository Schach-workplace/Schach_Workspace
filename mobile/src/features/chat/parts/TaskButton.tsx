import { Pressable, StyleSheet, Text } from "react-native";
import { usePressOnce } from "../../../ui/Button";
import { icons } from "../../../ui/icons";
import { border, color, radius, size, space, stroke, text } from "../../../ui/theme";

export type TaskButtonProps = {
  code: string; // number of the task: "SCH-1001"
  title?: string; // only spoken
  onPress: () => void;
  testID?: string;
};

// Under a message that belongs to a task
export function TaskButton({ code, title, onPress, testID }: TaskButtonProps) {
  const open = usePressOnce(onPress);
  return (
    <Pressable
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={title ? `Open ${code}, ${title}` : `Open ${code}`}
      testID={testID}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <icons.tasks size={size.buttonIcon} color={color.ink} strokeWidth={stroke.icon} />
      <Text style={styles.words}>{`Open ${code}`}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    maxWidth: "100%",
    minHeight: size.button,
    marginTop: space.snug,
    paddingVertical: space.sm,
    paddingHorizontal: space.wide,
    borderWidth: border.control,
    borderColor: color.control,
    borderRadius: radius.field,
    backgroundColor: color.card,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  pressed: { backgroundColor: color.soft },
  words: { ...text.label, flexShrink: 1, color: color.ink },
});
