import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import type { AppIcon } from "./icons";
import { color, size, space, stroke, text } from "./theme";

export type CallControlProps = {
  icon: AppIcon;
  label: string; // the state as a word: "Mic on", "Mic off"
  spokenLabel?: string; // what a tap does: "Turn microphone on"
  onPress: () => void;
  off?: boolean; // white circle: this is off right now
  busy?: boolean; // Present waits for the permission of the phone
  testID?: string;
};

// One round control with its word. All of them stand in one CallRow, EndCall is the last.
// The screen reader hears the state and then the action: "Mic off. Turn microphone on".
export function CallControl({ icon: Icon, label, spokenLabel, onPress, off = false, busy = false, testID }: CallControlProps) {
  const mark = off ? color.ink : color.white;
  return (
    <Pressable
      onPress={busy ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={spokenLabel ? `${label}. ${spokenLabel}` : label}
      aria-busy={busy}
      testID={testID}
      style={callControlStyles.control}
    >
      {({ pressed }) => (
        <>
          <View
            style={[
              callControlStyles.circle,
              { backgroundColor: off ? (pressed ? color.soft : color.white) : pressed ? color.sub : color.barRaised },
            ]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={mark} />
            ) : (
              <Icon size={size.callIcon} color={mark} strokeWidth={stroke.icon} />
            )}
          </View>
          <Text style={callControlStyles.word}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

// EndCall has the same shape
export const callControlStyles = StyleSheet.create({
  control: { alignItems: "center", gap: space.snug },
  circle: {
    width: size.callButton,
    height: size.callButton,
    borderRadius: size.callButton / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  word: { ...text.callLabel, color: color.white, textAlign: "center" },
});
