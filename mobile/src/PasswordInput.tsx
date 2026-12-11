import { useState } from "react";
import {
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { ui } from "./ConnectUI";
import { colors, metrics } from "./mobileTheme";

type Props = Omit<TextInputProps, "secureTextEntry" | "value"> & {
  accessibilityLabel: string;
  value: string;
};

export default function PasswordInput({
  accessibilityLabel,
  value,
  style,
  ...input
}: Props) {
  const [visible, setVisible] = useState(false);
  const [filled, setFilled] = useState(!!value);
  if (filled !== !!value) {
    setFilled(!!value);
    if (!value) setVisible(false);
  }
  const disabled = input.editable === false || !value;

  return (
    <View style={styles.control}>
      <TextInput
        {...input}
        accessibilityLabel={accessibilityLabel}
        style={[ui.input, style, styles.input]}
        placeholderTextColor="#6b7588"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        secureTextEntry={!visible}
        value={value}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${visible ? "Hide" : "Show"} ${accessibilityLabel.toLowerCase()}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => setVisible(!visible)}
        style={({ pressed }) => [
          styles.toggle,
          (disabled || pressed) && styles.dimmed,
        ]}
      >
        <View style={styles.eye}>
          <View style={styles.pupil} />
        </View>
        {visible && <View style={styles.slash} />}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  control: { position: "relative" },
  input: { paddingEnd: metrics.touch + 8 },
  toggle: {
    position: "absolute",
    end: 1,
    top: 1,
    bottom: 1,
    width: metrics.touch,
    alignItems: "center",
    justifyContent: "center",
  },
  dimmed: { opacity: 0.55 },
  eye: {
    width: 15,
    height: 15,
    borderWidth: 1.5,
    borderColor: colors.secondary,
    borderTopStartRadius: 10,
    borderBottomEndRadius: 10,
    borderTopEndRadius: 3,
    borderBottomStartRadius: 3,
    transform: [{ rotate: "45deg" }],
    alignItems: "center",
    justifyContent: "center",
  },
  pupil: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.secondary,
  },
  slash: {
    position: "absolute",
    width: 22,
    height: 1.5,
    backgroundColor: colors.secondary,
    transform: [{ rotate: "45deg" }],
  },
});
