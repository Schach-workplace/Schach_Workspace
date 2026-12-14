import { useState } from "react";
import { StyleSheet, type TextInputProps } from "react-native";
import { Pressable, TextInput, Box } from "./GluestackUI";
import { ui } from "./ConnectUI";
import { colors, metrics, space } from "./mobileTheme";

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
  const [focused, setFocused] = useState(false);
  const [filled, setFilled] = useState(!!value);
  if (filled !== !!value) {
    setFilled(!!value);
    if (!value) setVisible(false);
  }
  const disabled = input.editable === false || !value;

  return (
    <Box style={styles.control}>
      <TextInput
        {...input}
        accessibilityLabel={accessibilityLabel}
        style={[ui.input, style, styles.input, focused && styles.focused]}
        placeholderTextColor={colors.secondary}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        secureTextEntry={!visible}
        value={value}
        onFocus={(event) => {
          setFocused(true);
          input.onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          input.onBlur?.(event);
        }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${visible ? "Hide" : "Show"} ${accessibilityLabel.toLowerCase()}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => setVisible((shown) => !shown)}
        style={({ pressed }) => [
          styles.toggle,
          disabled && styles.dimmed,
          pressed && styles.pressed,
        ]}
      >
        <Box
          style={styles.eye}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Box style={styles.pupil} />
        </Box>
        {visible && <Box style={styles.slash} />}
      </Pressable>
    </Box>
  );
}

const styles = StyleSheet.create({
  control: { position: "relative" },
  input: { paddingEnd: metrics.touch + space.sm },
  focused: { borderColor: colors.focus },
  toggle: {
    position: "absolute",
    end: 1,
    top: 1,
    bottom: 1,
    width: metrics.touch,
    borderRadius: metrics.radius,
    alignItems: "center",
    justifyContent: "center",
  },
  dimmed: { opacity: 0.55 },
  pressed: { backgroundColor: colors.accentSoft },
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
