import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";
import { copy as copyStyle } from "./copy";

/** Requests an emailed reset link. The link opens the web workspace, where the
 * new password is chosen; the app never handles reset tokens. */
export default function ForgotPassword({
  server,
  initialEmail,
  onBack,
}: {
  server: string;
  initialEmail: string;
  onBack: () => void;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");
  return (
    <View style={copyStyle.stack}>
      <Text style={ui.title} accessibilityRole="header">
        Reset your password
      </Text>
      <Text style={ui.subtitle}>
        Enter the email you sign in with. We will email a link to choose a new
        password.
      </Text>
      {sent ? (
        <Text style={copyStyle.text} accessibilityRole="alert">
          {sent}
        </Text>
      ) : (
        <>
          <TextInput
            placeholderTextColor="#6b7588"
            style={ui.input}
            accessibilityLabel="Email"
            placeholder="you@company.com"
            autoComplete="username"
            textContentType="username"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            editable={!busy}
            value={email}
            onChangeText={setEmail}
          />
          <Action
            primary
            disabled={busy || !email.trim()}
            title={busy ? "Sending…" : "Email me a reset link"}
            onPress={() => {
              setBusy(true);
              setError("");
              void client
                .publicRequest<{ message?: string }>(
                  server,
                  "/auth/password-reset/request",
                  "POST",
                  { email: email.trim() },
                )
                .then((r) =>
                  setSent(
                    r.message ||
                      "If an account uses this email, a reset link is on its way.",
                  ),
                )
                .catch((e: Error) => setError(e.message))
                .finally(() => setBusy(false));
            }}
          />
        </>
      )}
      {!!error && (
        <Text style={ui.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <Action title="Back to sign in" quiet disabled={busy} onPress={onBack} />
    </View>
  );
}
