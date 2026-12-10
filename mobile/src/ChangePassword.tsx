import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Action } from "./ConnectUI";
import { client } from "./client";
import { copy as copyStyle } from "./copy";
import { mobileUI } from "./MobileUI";
import { styles } from "./Workspace";

/** Matches the server rule: at least 12 characters. */
export const minimumPasswordLength = 12;

export function changePasswordProblem(
  current: string,
  next: string,
  repeat: string,
) {
  if (!current) return "Enter your current password.";
  if (next.length < minimumPasswordLength)
    return `Use at least ${minimumPasswordLength} characters.`;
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
        other devices.
      </Text>
      <TextInput
        placeholderTextColor="#6b7588"
        style={styles.input}
        accessibilityLabel="Current password"
        placeholder="Current password"
        secureTextEntry
        autoComplete="current-password"
        value={current}
        onChangeText={(v) => {
          setCurrent(v);
          setDone(false);
        }}
      />
      <TextInput
        placeholderTextColor="#6b7588"
        style={styles.input}
        accessibilityLabel="New password"
        placeholder="New password (12+ characters)"
        secureTextEntry
        autoComplete="new-password"
        value={next}
        onChangeText={setNext}
      />
      <TextInput
        placeholderTextColor="#6b7588"
        style={styles.input}
        accessibilityLabel="Repeat new password"
        placeholder="Repeat new password"
        secureTextEntry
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
