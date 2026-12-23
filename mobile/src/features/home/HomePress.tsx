import type { ReactNode } from "react";
import { Pressable, type StyleProp, type ViewStyle } from "react-native";
import { usePressOnce } from "../../ui/Button";
import { size } from "../../ui/theme";

export type HomePressProps = {
  label: string; // one sentence for the screen reader, for everything inside
  onPress: () => void;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

// A press area with a drawing of its own: the big number, a round shortcut, a meeting of the day, a ring
// of the team. No shared part looks like these, and only Home has them.
export function HomePress({ label, onPress, children, style, testID }: HomePressProps) {
  const press = usePressOnce(onPress);
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => [{ minHeight: size.touch }, style, pressed && { opacity: 0.6 }]}
    >
      {children}
    </Pressable>
  );
}
