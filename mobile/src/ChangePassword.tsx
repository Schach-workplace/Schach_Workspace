import { useRef, useState } from "react";
import { StyleSheet } from "react-native";
import { Text, Box } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";
import { copy as copyStyle } from "./copy";
import { mobileUI } from "./MobileUI";
import PasswordInput from "./PasswordInput";
import { colors, metrics, space, typeScale } from "./mobileTheme";
import {
  newPasswordProblem,
  passwordRequirement,
} from "../../shared/auth/password";

export function changePasswordProblem(
  current: string,
  next: string,
  repeat: string,
) {
  if (!current) return "Enter your current password.";
  const problem = newPasswordProblem(next);
  if (problem) return problem;
  if (next !== repeat) return "The new passwords do not match.";
  if (next === current) return "Choose a password you are not using now.";
  return "";
}

export default function ChangePassword() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const pending = useRef(false);
  const problem = changePasswordProblem(current, next, repeat);

  async function submit() {
    if (pending.current || problem) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await client.request("/auth/password", "POST", {
        currentPassword: current,
        newPassword: next,
      });
      setCurrent("");
      setNext("");
      setRepeat("");
      setDone(true);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Unable to change the password. Try again.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <Box style={copyStyle.stack}>
      <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
        Password
      </Text>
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
          onChangeText={(v) => {
            setCurrent(v);
            setDone(false);
          }}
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
        title={busy ? "Changing…" : "Change password"}
        disabled={!!problem}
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
