import { StyleSheet } from "react-native";
import { Text, Box } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { copy as copyStyle } from "./copy";
import { mobileUI } from "./MobileUI";
import PasswordInput from "./PasswordInput";
import { colors, metrics, space, typeScale } from "./mobileTheme";
import {
  changePasswordProblem,
  passwordRequirement,
  useChangePassword,
} from "./features/auth/passwordRules";

export { changePasswordProblem };

export default function ChangePassword({ onRequiredChange }: {
  onRequiredChange?: () => Promise<void>;
} = {}) {
  const {
    current, setCurrent, password: next, setPassword: setNext, repeat, setRepeat,
    busy, message: error, done, checkAgain: retryCheck, submit,
  } = useChangePassword(onRequiredChange);
  const problem = changePasswordProblem(current, next, repeat);

  return (
    <Box style={copyStyle.stack}>
      {!onRequiredChange && <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
        Password
      </Text>}
      {!retryCheck && <>
      <Text style={copyStyle.text}>
        Changing your password keeps this device signed in and signs out your
        other devices.
      </Text>
      <Box style={passwordStyles.field}>
        <Text style={passwordStyles.label}>Current password</Text>
        <PasswordInput
          accessibilityLabel="Current password"
          autoComplete="current-password"
          textContentType="password"
          style={passwordStyles.input}
          editable={!busy}
          value={current}
          onChangeText={setCurrent}
        />
      </Box>
      <Box style={passwordStyles.field}>
        <Text style={passwordStyles.label}>New password</Text>
        <Text style={mobileUI.secondary}>{passwordRequirement}</Text>
        <PasswordInput
          accessibilityLabel="New password"
          accessibilityHint={passwordRequirement}
          autoComplete="new-password"
          textContentType="newPassword"
          style={passwordStyles.input}
          editable={!busy}
          value={next}
          onChangeText={setNext}
        />
      </Box>
      <Box style={passwordStyles.field}>
        <Text style={passwordStyles.label}>Repeat new password</Text>
        <PasswordInput
          accessibilityLabel="Repeat new password"
          autoComplete="new-password"
          textContentType="newPassword"
          style={passwordStyles.input}
          editable={!busy}
          value={repeat}
          onChangeText={setRepeat}
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
      </Box>
      {!!next && !!problem && current && (
        <Text style={mobileUI.secondary} accessibilityLiveRegion="polite">
          {problem}
        </Text>
      )}
      </>}
      {!!error && (
        <Text
          style={ui.error}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          {error}
        </Text>
      )}
      <Action
        primary
        busy={busy}
        title={retryCheck ? (busy ? "Checking session…" : "Retry session check") : busy ? "Changing…" : "Change password"}
        disabled={!!problem && !retryCheck}
        onPress={() => void submit()}
      />
      {done && (
        <Text
          style={[copyStyle.text, passwordStyles.success]}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          Password changed. Your other devices were signed out.
        </Text>
      )}
    </Box>
  );
}

const passwordStyles = StyleSheet.create({
  field: { gap: space.sm },
  label: { fontSize: typeScale.support, fontWeight: "600", color: colors.text },
  input: { marginVertical: 0 },
  success: {
    padding: space.md,
    borderRadius: metrics.radius,
    backgroundColor: colors.successSurface,
  },
});
