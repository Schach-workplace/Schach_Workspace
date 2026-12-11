import { useState } from "react";
import { Text, View } from "react-native";
import { Action } from "./ConnectUI";
import { client } from "./client";
import { copy as copyStyle } from "./copy";
import { mobileUI } from "./MobileUI";
import PasswordInput from "./PasswordInput";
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
  const problem = changePasswordProblem(current, next, repeat);
  return (
    <View style={copyStyle.stack}>
      <Text accessibilityRole="header" style={mobileUI.sectionTitle}>
        Password
      </Text>
      <Text style={copyStyle.text}>
        Changing your password keeps this device signed in and signs out your
        other devices. {passwordRequirement}
      </Text>
      <PasswordInput
        accessibilityLabel="Current password"
        placeholder="Current password"
        autoComplete="current-password"
        value={current}
        onChangeText={(v) => {
          setCurrent(v);
          setDone(false);
        }}
      />
      <PasswordInput
        accessibilityLabel="New password"
        placeholder="New password"
        autoComplete="new-password"
        value={next}
        onChangeText={setNext}
      />
      <PasswordInput
        accessibilityLabel="Repeat new password"
        placeholder="Repeat new password"
        autoComplete="new-password"
        value={repeat}
        onChangeText={setRepeat}
      />
      {!!next && !!problem && current && (
        <Text style={copyStyle.text}>{problem}</Text>
      )}
      <Action
        primary
        title={busy ? "Changing…" : "Change password"}
        disabled={busy || !!problem}
        onPress={() => {
          setBusy(true);
          setError("");
          client
            .request("/auth/password", "POST", {
              currentPassword: current,
              newPassword: next,
            })
            .then(() => {
              setCurrent("");
              setNext("");
              setRepeat("");
              setDone(true);
            })
            .catch((e: Error) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      />
      {done && (
        <Text style={copyStyle.text} accessibilityRole="alert">
          Password changed. Your other devices were signed out.
        </Text>
      )}
      {!!error && (
        <Text style={{ color: "#923b32" }} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </View>
  );
}
