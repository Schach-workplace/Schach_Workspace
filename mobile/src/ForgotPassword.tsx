import { useRef, useState } from "react";
import { Text, TextInput, Box } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { client } from "./client";
import { copy as copyStyle } from "./copy";
import ConfirmPasswordReset from "./ConfirmPasswordReset";
import { LoginHeading, loginUI } from "./LoginFrame";
import { colors } from "./mobileTheme";

export default function ForgotPassword({
  server,
  initialEmail,
  onSignIn,
}: {
  server: string;
  initialEmail: string;
  onSignIn: () => void;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");
  const [confirming, setConfirming] = useState(false);
  const pending = useRef(false);

  async function requestLink() {
    const address = email.trim();
    if (pending.current || !address) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await client.publicRequest<{ message?: string }>(
        server,
        "/auth/password-reset/request",
        "POST",
        { email: address },
      );
      setSent(
        response.message ||
          "If an account uses this email, a reset link is on its way.",
      );
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Unable to send a reset link. Try again.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (confirming)
    return <ConfirmPasswordReset server={server} onSignIn={onSignIn} />;

  return (
    <Box style={loginUI.form}>
      <LoginHeading
        title="Reset your password"
        description={
          sent
            ? undefined
            : "Enter the email you use to sign in. We’ll send a link to choose a new password."
        }
      />
      {sent ? (
        <Box style={loginUI.status}>
          <Text
            style={copyStyle.text}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            {sent}
          </Text>
          <Text style={ui.subtitle}>
            Open the link in your email to continue in your browser, or copy it to finish here.
          </Text>
        </Box>
      ) : (
        <>
          <Box style={loginUI.field}>
            <Text style={loginUI.label}>Email</Text>
            <TextInput
              placeholderTextColor={colors.secondary}
              style={[ui.input, loginUI.input]}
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
              returnKeyType="go"
              onSubmitEditing={() => void requestLink()}
            />
            {!!error && (
              <Text
                style={[ui.error, loginUI.feedback]}
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
              >
                {error}
              </Text>
            )}
          </Box>
          <Action
            primary
            busy={busy}
            disabled={!email.trim()}
            title={busy ? "Sending…" : "Email me a reset link"}
            onPress={() => void requestLink()}
          />
        </>
      )}
      <Box style={loginUI.actions}>
        <Action
          title="Use an emailed reset link"
          primary={!!sent}
          disabled={busy}
          onPress={() => setConfirming(true)}
        />
        <Action
          title="Sign in"
          quiet
          centered
          disabled={busy}
          onPress={onSignIn}
        />
      </Box>
    </Box>
  );
}
