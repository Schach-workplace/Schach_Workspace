import { Action, ui } from "../ConnectUI";
import { useEffect, useRef, useState } from "react";
import { Redirect } from "expo-router";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { client, NativeApiError } from "../client";
import { configuredServer, serverHost } from "../serverConfig";
import { useWorkspace } from "../Workspace";
import LoginFrame from "../LoginFrame";
import ForgotPassword from "../ForgotPassword";
import PasswordInput from "../PasswordInput";
import { colors, typeScale } from "../mobileTheme";
import { copy as copyStyle } from "../copy";
export default function Login() {
  const w = useWorkspace();
  // Distribution builds sign in to the configured server; only development
  // builds may type a server (or override the configured one).
  const configured = configuredServer();
  const dev = typeof __DEV__ !== "undefined" && __DEV__;
  const [custom, setCustom] = useState(!configured);
  const [endpoint, setEndpoint] = useState(client.endpoint || configured);
  const server = custom ? endpoint : configured;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verification, setVerification] = useState<"authenticator" | "recovery" | null>(null);
  const [verificationCode, setVerificationCode] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [forgot, setForgot] = useState(false);
  const [resetServer, setResetServer] = useState("");
  // Offer "Forgot password?" only when this server can send email.
  useEffect(() => {
    let live = true;
    const target = server.trim();
    const timer = setTimeout(() => {
      if (!target) return;
      void client
        .publicRequest<{ available?: boolean }>(target, "/auth/password-reset")
        .then((r) => live && setResetServer(r.available ? target : ""))
        .catch(() => live && setResetServer(""));
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [server]);
  function changeVerification(method: typeof verification) {
    setVerification(method);
    setVerificationCode("");
    w.setError("");
  }
  const codeReady = verification === "authenticator"
    ? /^\d{6}$/.test(verificationCode)
    : !!verificationCode;
  async function submit() {
    if (pending.current || (verification && !codeReady)) return;
    pending.current = true;
    setBusy(true);
    w.setError("");
    try {
      await w.signIn(
        server,
        email,
        password,
        verification === "authenticator" ? verificationCode : "",
        verification === "recovery" ? verificationCode : "",
      );
      setPassword("");
      setVerificationCode("");
    } catch (error) {
      if (error instanceof NativeApiError) {
        if (error.code === "mfa_required" && !verification) {
          changeVerification("authenticator");
          return;
        }
        if (verification && ["invalid_credentials", "inactive_account"].includes(error.code)) {
          changeVerification(null);
          setPassword("");
        } else if (error.code === "invalid_mfa") {
          setVerificationCode("");
        }
      }
      w.setError(error instanceof Error ? error.message : "Unable to sign in.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  if (w.session) return <Redirect href="/(tabs)/chats" />;
  if (forgot && resetServer)
    return (
      <LoginFrame>
        <ForgotPassword
          server={resetServer}
          initialEmail={email}
          onBack={() => setForgot(false)}
        />
      </LoginFrame>
    );
  if (verification) {
    const authenticator = verification === "authenticator";
    return (
      <LoginFrame>
        <Text accessibilityRole="header" style={s.label}>Verify your sign-in</Text>
        <Text style={s.hint}>
          {authenticator
            ? "Enter the six-digit code from your authenticator app."
            : "Enter one of your single-use recovery codes."}
        </Text>
        <Text style={s.label}>{authenticator ? "Authenticator code" : "Recovery code"}</Text>
        <TextInput
          key={verification}
          placeholderTextColor="#6b7588"
          style={ui.input}
          accessibilityLabel={authenticator ? "Authenticator code" : "Recovery code"}
          autoComplete={authenticator ? "one-time-code" : "off"}
          textContentType={authenticator ? "oneTimeCode" : "none"}
          keyboardType={authenticator ? "number-pad" : "default"}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={!authenticator}
          editable={!busy}
          value={verificationCode}
          onChangeText={(value) =>
            setVerificationCode(authenticator
              ? value.replace(/\D/g, "").slice(0, 6)
              : value.trim().toLowerCase().slice(0, 32))
          }
        />
        <Action
          primary
          title={busy ? "Signing in…" : "Verify and sign in"}
          disabled={busy || !codeReady}
          onPress={() => void submit()}
        />
        <Action
          quiet
          title={authenticator ? "Use a recovery code" : "Use an authenticator code"}
          disabled={busy}
          onPress={() => changeVerification(authenticator ? "recovery" : "authenticator")}
        />
        <Action
          quiet
          title="Back to sign in"
          disabled={busy}
          onPress={() => {
            setPassword("");
            changeVerification(null);
          }}
        />
        {!!w.error && <Text style={ui.error} accessibilityRole="alert">{w.error}</Text>}
      </LoginFrame>
    );
  }
  return (
    <LoginFrame>
      {custom && <Text style={s.label}>Company server</Text>}
      {custom ? (
        <TextInput
          placeholderTextColor="#6b7588"
          style={ui.input}
          accessibilityLabel="Company server"
          placeholder="https://workspace.example.in"
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy}
          value={endpoint}
          onChangeText={setEndpoint}
        />
      ) : (
        <Text style={serverStyle}>{serverHost(configured)}</Text>
      )}
      {!custom && dev && (
        <Action
          title="Use a different server"
          disabled={busy}
          onPress={() => setCustom(true)}
        />
      )}
      <View style={copyStyle.stack}>
        <Text style={s.label}>Email</Text>
        <TextInput
          placeholderTextColor="#6b7588"
          style={ui.input}
          accessibilityLabel="Email"
          placeholder="you@company.com"
          autoComplete="username"
          textContentType="username"
          autoCorrect={false}
          editable={!busy}
          autoCapitalize="none"
          keyboardType="email-address"
          value={email}
          onChangeText={setEmail}
        />
      </View>
      <View style={copyStyle.stack}>
        <Text style={s.label}>Password</Text>
        <PasswordInput
          accessibilityLabel="Password"
          placeholder="Your password"
          autoComplete="current-password"
          textContentType="password"
          editable={!busy}
          value={password}
          onChangeText={setPassword}
        />
      </View>
      <Action
        primary
        disabled={busy}
        title={busy ? "Signing in…" : "Sign in"}
        onPress={() => void submit()}
      />
      {!!resetServer && resetServer === server.trim() && (
        <Action
          title="Forgot password?"
          quiet
          disabled={busy}
          onPress={() => setForgot(true)}
        />
      )}
      {!!w.error && (
        <Text style={ui.error} accessibilityRole="alert">
          {w.error}
        </Text>
      )}
    </LoginFrame>
  );
}
const serverStyle = {
  fontSize: typeScale.support,
  color: colors.secondary,
  marginBottom: 6,
};
const s = StyleSheet.create({
  label: { fontSize: typeScale.support, color: colors.text, fontWeight: "600" },
  hint: {
    fontSize: typeScale.support,
    color: colors.secondary,
    lineHeight: 21,
    marginTop: 6,
  },
});
