import { Action, ui } from "../ConnectUI";
import { useEffect, useRef, useState } from "react";
import { Redirect } from "expo-router";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { client } from "../client";
import { configuredServer, serverHost } from "../serverConfig";
import { useWorkspace } from "../Workspace";
import LoginFrame from "../LoginFrame";
import ForgotPassword from "../ForgotPassword";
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
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState("");
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [verification, setVerification] = useState(false);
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
        <TextInput
          placeholderTextColor="#6b7588"
          style={ui.input}
          accessibilityLabel="Password"
          placeholder="Your password"
          autoComplete="current-password"
          textContentType="password"
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy}
          secureTextEntry={!visible}
          value={password}
          onChangeText={setPassword}
        />
        <Action
          title={visible ? "Hide password" : "Show password"}
          onPress={() => setVisible(!visible)}
        />
      </View>
      {!verification && (
        <Action
          title="Use authenticator or recovery code"
          onPress={() => setVerification(true)}
        />
      )}
      {verification && (
        <View style={s.security}>
          <Text style={s.label}>Additional verification</Text>
          <Text style={s.hint}>
            If your account uses two-step verification, enter an authenticator
            code or a recovery code.
          </Text>
          <Text style={s.label}>Authenticator code</Text>
          <TextInput
            placeholderTextColor="#6b7588"
            style={ui.input}
            accessibilityLabel="Authenticator code"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            editable={!busy}
            placeholder="6-digit code"
            keyboardType="number-pad"
            value={code}
            maxLength={6}
            onChangeText={setCode}
          />
          <Text style={s.label}>Recovery code</Text>
          <TextInput
            placeholderTextColor="#6b7588"
            style={ui.input}
            accessibilityLabel="Recovery code"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            editable={!busy}
            placeholder="Single-use recovery code"
            value={recovery}
            maxLength={32}
            onChangeText={setRecovery}
          />
        </View>
      )}
      <Action
        primary
        disabled={busy}
        title={busy ? "Signing in…" : "Sign in"}
        onPress={() => {
          if (pending.current) return;
          pending.current = true;
          setBusy(true);
          void w
            .signIn(server, email, password, code, recovery)
            .then(() => {
              setPassword("");
              setCode("");
              setRecovery("");
            })
            .catch((e) => w.setError(e.message))
            .finally(() => {
              pending.current = false;
              setBusy(false);
            });
        }}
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
  security: {
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 4,
  },
});
