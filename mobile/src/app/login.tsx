import { Action, ui } from "../ConnectUI";
import { Redirect } from "expo-router";
import { Text, TextInput, Box } from "../GluestackUI";
import { useWorkspace } from "../Workspace";
import LoginFrame, { LoginHeading, loginUI } from "../LoginFrame";
import ForgotPassword from "../ForgotPassword";
import JoinInvitation from "../JoinInvitation";
import ConfirmPasswordReset from "../ConfirmPasswordReset";
import PasswordInput from "../PasswordInput";
import { colors } from "../mobileTheme";
import { useSignIn } from "../features/auth/useSignIn";
export default function Login() {
  const w = useWorkspace();
  const s = useSignIn(w);
  const { busy, email, received, server, submit, verification } = s;
  if (w.session) return <Redirect href="/(tabs)/home" />;
  if (s.page === "join")
    return <JoinInvitation key={server + (received?.request ?? "")} initialLink={received?.link} server={server}
      onSignIn={s.finishJoin} />;
  if (s.page === "new_password" && received)
    return <LoginFrame><ConfirmPasswordReset key={received.request} initialLink={received.link}
      server={server} onSignIn={s.finishReset} /></LoginFrame>;
  if (s.page === "forgot")
    return (
      <LoginFrame>
        <ForgotPassword
          server={s.resetServer}
          initialEmail={email.includes("@") ? email : ""}
          onSignIn={s.finishReset}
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
            value={s.code}
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
            onChangeText={s.setCode}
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
            disabled={!s.codeReady}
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
              s.changeVerification(authenticator ? "recovery" : "authenticator")
            }
          />
          <Action
            quiet
            title="Back to sign in"
            disabled={busy}
            onPress={s.back}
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
        description="Use your company email or employee ID and password."
      />
      {s.staging && <Text style={ui.subtitle}>Staging · {server} · Use fictional accounts only.</Text>}
      {s.showServerField && (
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
            value={s.endpoint}
            keyboardType="url"
            onChangeText={s.setEndpoint}
          />
        </Box>
      )}
      <Box style={loginUI.field}>
        <Text style={loginUI.label}>Email or employee ID</Text>
        <TextInput
          placeholderTextColor={colors.secondary}
          style={[ui.input, loginUI.input]}
          accessibilityLabel="Email or employee ID"
          placeholder="Email or employee ID"
          autoComplete="username"
          textContentType="username"
          autoCorrect={false}
          editable={!busy}
          autoCapitalize="none"
          keyboardType="default"
          value={email}
          onChangeText={s.setEmail}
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
          value={s.password}
          onChangeText={s.setPassword}
          style={loginUI.input}
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
      </Box>
      {s.reason === "account_ready" && (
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
        {s.canResetPassword && (
          <Action
            title="Forgot password?"
            quiet
            disabled={busy}
            onPress={s.openForgot}
          />
        )}
        {s.canJoin && (
          <Action title="Use an invitation link" quiet disabled={busy} onPress={s.openJoin} />
        )}
        {s.canChangeServer && (
          <Action
            title="Use a different server"
            quiet
            disabled={busy}
            onPress={s.changeServer}
          />
        )}
      </Box>
    </LoginFrame>
  );
}
