import { Action, ui } from "../ConnectUI";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Redirect } from "expo-router";
import { BackHandler, Platform } from "react-native";
import { Text, TextInput, Box } from "../GluestackUI";
import { client, NativeApiError } from "../client";
import { configuredServer, expoGoServerPinned } from "../serverConfig";
import { useWorkspace } from "../Workspace";
import LoginFrame, { LoginHeading, loginUI } from "../LoginFrame";
import ForgotPassword from "../ForgotPassword";
import JoinInvitation from "../JoinInvitation";
import PasswordInput from "../PasswordInput";
import { colors } from "../mobileTheme";
export default function Login() {
  const w = useWorkspace();
  // Distribution builds sign in to the configured server; only development
  // builds may type a server (or override the configured one).
  const configured = configuredServer();
  const dev =
    typeof __DEV__ !== "undefined" && __DEV__ && !expoGoServerPinned();
  const [custom, setCustom] = useState(!configured);
  const [endpoint, setEndpoint] = useState(client.endpoint || configured);
  const server = custom ? endpoint : configured;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verification, setVerification] = useState<
    "authenticator" | "recovery" | null
  >(null);
  const [verificationCode, setVerificationCode] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [forgot, setForgot] = useState(false);
  const [joining, setJoining] = useState(false);
  const [invitationJoined, setInvitationJoined] = useState(false);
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
  const returnToCredentials = useEffectEvent(() => {
    if (pending.current) return true;
    if (joining) setJoining(false);
    else if (forgot) setForgot(false);
    else {
      setPassword("");
      changeVerification(null);
    }
    return true;
  });
  useEffect(() => {
    if (Platform.OS !== "android" || w.session || (!forgot && !joining && !verification)) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => returnToCredentials());
    return () => listener.remove();
  }, [forgot, joining, verification, w.session]);
  const codeReady =
    verification === "authenticator"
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
        if (
          verification &&
          ["invalid_credentials", "inactive_account"].includes(error.code)
        ) {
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
  if (w.session) return <Redirect href="/(tabs)/home" />;
  if (joining)
    return <JoinInvitation key={server} server={server} onSignIn={(invitedEmail, created) => {
      if (invitedEmail) setEmail(invitedEmail);
      setPassword("");
      w.setError("");
      setInvitationJoined(!!created);
      setJoining(false);
    }} />;
  if (forgot && resetServer)
    return (
      <LoginFrame>
        <ForgotPassword
          server={resetServer}
          initialEmail={email}
          onSignIn={() => setForgot(false)}
        />
      </LoginFrame>
    );
  if (verification) {
    const authenticator = verification === "authenticator";
    const codeLabel = authenticator ? "Authenticator code" : "Recovery code";
    return (
      <LoginFrame>
        <LoginHeading
          title="Verify your sign-in"
          description={
            authenticator
              ? "Enter the six-digit code from your authenticator app."
              : "Enter one of your single-use recovery codes."
          }
        />
        <Box style={loginUI.field}>
          <Text style={loginUI.label}>{codeLabel}</Text>
          <TextInput
            key={verification}
            placeholderTextColor={colors.secondary}
            style={[ui.input, loginUI.input]}
            accessibilityLabel={codeLabel}
            autoComplete={authenticator ? "one-time-code" : "off"}
            textContentType={authenticator ? "oneTimeCode" : "none"}
            keyboardType={authenticator ? "number-pad" : "default"}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry={!authenticator}
            editable={!busy}
            value={verificationCode}
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
            onChangeText={(value) =>
              setVerificationCode(
                authenticator
                  ? value.replace(/\D/g, "").slice(0, 6)
                  : value.trim().toLowerCase().slice(0, 32),
              )
            }
          />
          {!!w.error && (
            <Text
              style={[ui.error, loginUI.feedback]}
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
            >
              {w.error}
            </Text>
          )}
        </Box>
        <Box style={loginUI.actions}>
          <Action
            primary
            busy={busy}
            title={busy ? "Signing in…" : "Verify and sign in"}
            disabled={!codeReady}
            onPress={() => void submit()}
          />
          <Action
            title={
              authenticator
                ? "Use a recovery code"
                : "Use an authenticator code"
            }
            disabled={busy}
            onPress={() =>
              changeVerification(authenticator ? "recovery" : "authenticator")
            }
          />
          <Action
            quiet
            title="Use email and password"
            disabled={busy}
            onPress={() => {
              setPassword("");
              changeVerification(null);
            }}
          />
        </Box>
      </LoginFrame>
    );
  }
  return (
    <LoginFrame>
      <LoginHeading
        title="Sign in"
        accessibilityLabel="Sign in to Workspace"
        description="Use your company email and password."
      />
      {custom && (
        <Box style={loginUI.field}>
          <Text style={loginUI.label}>Company server</Text>
          <TextInput
            placeholderTextColor={colors.secondary}
            style={[ui.input, loginUI.input]}
            accessibilityLabel="Company server"
            placeholder="https://workspace.example.in"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            value={endpoint}
            keyboardType="url"
            onChangeText={setEndpoint}
          />
        </Box>
      )}
      <Box style={loginUI.field}>
        <Text style={loginUI.label}>Email</Text>
        <TextInput
          placeholderTextColor={colors.secondary}
          style={[ui.input, loginUI.input]}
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
      </Box>
      <Box style={loginUI.field}>
        <Text style={loginUI.label}>Password</Text>
        <PasswordInput
          accessibilityLabel="Password"
          placeholder="Your password"
          autoComplete="current-password"
          textContentType="password"
          editable={!busy}
          value={password}
          onChangeText={setPassword}
          style={loginUI.input}
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
      </Box>
      {invitationJoined && (
        <Text accessibilityLiveRegion="polite" style={ui.subtitle}>
          Invitation accepted. Sign in with your new password.
        </Text>
      )}
      {!!w.error && (
        <Text
          style={[ui.error, loginUI.feedback]}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          {w.error}
        </Text>
      )}
      <Box style={loginUI.actions}>
        <Action
          primary
          busy={busy}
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
        {!!server.trim() && (
          <Action title="Use an invitation link" quiet disabled={busy} onPress={() => setJoining(true)} />
        )}
        {dev && !custom && (
          <Action
            title="Use a different server"
            quiet
            disabled={busy}
            onPress={() => setCustom(true)}
          />
        )}
      </Box>
    </LoginFrame>
  );
}
