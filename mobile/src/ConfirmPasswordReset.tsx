import { useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Action, ui } from "./ConnectUI";
import { client, NativeApiError } from "./client";
import { copy as copyStyle } from "./copy";
import PasswordInput from "./PasswordInput";
import {
  newPasswordProblem,
  passwordRequirement,
} from "../../shared/auth/password";

function resetToken(link: string, server: string) {
  try {
    const url = new URL(link.trim());
    const origin = new URL(server.trim());
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.origin === origin.origin &&
      !url.username &&
      !url.password &&
      !url.search &&
      url.pathname === "/"
    )
      return /^#\/reset-password\?token=([0-9a-f]{64})$/.exec(url.hash)?.[1];
  } catch {
    // A pasted value that is not a complete Workspace reset link is invalid.
  }
}

export default function ConfirmPasswordReset({
  server,
  onBack,
}: {
  server: string;
  onBack: () => void;
}) {
  const [link, setLink] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);

  async function submit() {
    if (pending.current || done) return;
    const token = resetToken(link, server);
    const problem = newPasswordProblem(password);
    if (!token) {
      setError("Paste the complete reset link from this Workspace server.");
      return;
    }
    if (problem || password !== repeat) {
      setError(problem || "The two passwords do not match.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await client.publicRequest(
        server,
        "/auth/password-reset/confirm",
        "POST",
        {
          token,
          password,
        },
      );
      setLink("");
      setPassword("");
      setRepeat("");
      setDone(true);
    } catch (e) {
      if (e instanceof NativeApiError && e.code === "reset_link_invalid")
        setLink("");
      setError(
        e instanceof NativeApiError
          ? e.message
          : "Unable to change the password. Try again.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={copyStyle.stack}>
      <Text style={ui.title} accessibilityRole="header">
        {done ? "Password changed" : "Choose a new password"}
      </Text>
      {done ? (
        <Text style={copyStyle.text} accessibilityLiveRegion="polite">
          Sign in with your new password.
        </Text>
      ) : (
        <>
          <Text style={ui.subtitle}>
            Paste the link from your reset email. Changing your password signs
            you out on every device.
          </Text>
          <Text style={copyStyle.text}>Emailed reset link</Text>
          <TextInput
            accessibilityLabel="Emailed reset link"
            value={link}
            onChangeText={setLink}
            editable={!busy}
            autoComplete="off"
            textContentType="none"
            importantForAutofill="no"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            style={ui.input}
          />
          <Text style={copyStyle.text}>New password</Text>
          <Text style={ui.subtitle}>{passwordRequirement}</Text>
          <PasswordInput
            accessibilityLabel="New password"
            value={password}
            onChangeText={setPassword}
            editable={!busy}
            autoComplete="new-password"
            textContentType="newPassword"
          />
          <Text style={copyStyle.text}>Repeat new password</Text>
          <PasswordInput
            accessibilityLabel="Repeat new password"
            value={repeat}
            onChangeText={setRepeat}
            editable={!busy}
            autoComplete="new-password"
            textContentType="newPassword"
          />
          {!!error && (
            <Text style={ui.error} accessibilityRole="alert">
              {error}
            </Text>
          )}
          <Action
            primary
            title={busy ? "Changing password…" : "Change password"}
            disabled={busy || !link.trim() || !password || !repeat}
            onPress={() => void submit()}
          />
        </>
      )}
      <Action title="Back to sign in" quiet disabled={busy} onPress={onBack} />
    </View>
  );
}
