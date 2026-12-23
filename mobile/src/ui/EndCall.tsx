import { Pressable, Text, View } from "react-native";
import { usePressOnce } from "./Button";
import { callControlStyles } from "./CallControl";
import { icons } from "./icons";
import { color, size, stroke } from "./theme";

export type EndCallProps = {
  onPress: () => void;
  group?: boolean; // the others go on without me: "Leave"
  ringing?: boolean; // nobody has answered yet: "Cancel"
  testID?: string;
};

// The red one, always the last in the CallRow.
export function EndCall({ onPress, group = false, ringing = false, testID }: EndCallProps) {
  const press = usePressOnce(onPress);
  const [word, spoken] = ringing ? ["Cancel", "Cancel call"] : group ? ["Leave", "Leave meeting"] : ["End", "End call"];
  return (
    <Pressable
      onPress={press}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      testID={testID}
      style={callControlStyles.control}
    >
      {({ pressed }) => (
        <>
          <View style={[callControlStyles.circle, { backgroundColor: pressed ? color.danger : color.hangUp }]}>
            <icons.leave size={size.callIcon} color={color.white} strokeWidth={stroke.icon} />
          </View>
          <Text style={callControlStyles.word}>{word}</Text>
        </>
      )}
    </Pressable>
  );
}
