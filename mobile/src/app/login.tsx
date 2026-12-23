import { useState } from "react";
import { Redirect } from "expo-router";
import { Action, ui } from "../ConnectUI";
import ConfirmPasswordReset from "../ConfirmPasswordReset";
import { Text, TextInput, Box } from "../GluestackUI";
import LoginFrame, { LoginHeading, loginUI } from "../LoginFrame";
import { useWorkspace } from "../Workspace";
import { ForgotScreen } from "../features/auth/ForgotScreen";
import { JoinInviteScreen } from "../features/auth/JoinInviteScreen";
import { noInternetSignIn, noInternetTitle } from "../features/auth/NoInternetSheet";
import { SignInScreen } from "../features/auth/SignInScreen";
import { useSignIn, type SignIn } from "../features/auth/useSignIn";
import { useFeedback } from "../feedback";
import { colors } from "../mobileTheme";
import { MessageProvider } from "../ui/Message";

export default function Login() {
  // The card of the app shows nothing while nobody is signed in, so these pages have their own
  return (
    <MessageProvider scope="sign-in">
      <LoginPages />
    </MessageProvider>
  );
}

function LoginPages() {
  const w = useWorkspace();
  const feedback = useFeedback();
  const s = useSignIn(w, {
    newPage: true,
    reason: w.signInReason ?? undefined,
    onLinkRefused: (text) => void feedback(text, "warning"),
  });
  const { received, server } = s;
  // While the app still starts, a link from an email waits for its answer here
  if (w.session) return w.restoring ? null : <Redirect href="/(tabs)/home" />;
  // With a reason, the error of the workspace only says the same in other words
  const workspaceError = s.reason ? "" : w.error;
  switch (s.page) {
    case "join":
      return (
        <JoinInviteScreen
          key={server + (received?.request ?? "")}
          server={server}
          initialLink={received?.link}
          signIn={(email, password) => w.signIn(server, email, password, "", "")}
          onSignIn={s.finishJoin}
          onBack={s.back}
        />
      );
    case "new_password":
      return <OldNewPassword key={received?.request} link={received?.link} server={server} onSignIn={s.finishReset} />;
    case "forgot":
      return <Forgot form={s} />;
    case "code":
      return <OldTwoStepCode form={s} error={workspaceError} />;
    default:
      return <SignInScreen form={s} error={workspaceError} />;
  }
}

function Forgot({ form }: { form: SignIn }) {
  const [haveLink, setHaveLink] = useState(false);
  if (haveLink) return <OldNewPassword server={form.resetServer} onSignIn={form.finishReset} />;
  return (
    <ForgotScreen
      server={form.resetServer}
      initialEmail={form.email.includes("@") ? form.email : ""}
      onBack={form.finishReset}
      onHaveLink={() => setHaveLink(true)}
    />
  );
}

// The old page stays until NewPassword is drawn (M2-T11.3)
function OldNewPassword({ link, server, onSignIn }: { link?: string; server: string; onSignIn: () => void }) {
  return (
    <LoginFrame>
      <ConfirmPasswordReset initialLink={link} server={server} onSignIn={onSignIn} />
    </LoginFrame>
  );
}

// The old page stays until TwoStepCode is drawn (M2-T10.2)
function OldTwoStepCode({ form: s, error: workspaceError }: { form: SignIn; error: string }) {
  const { busy, submit } = s;
  const authenticator = s.verification === "authenticator";
  const codeLabel = authenticator ? "Authenticator code" : "Recovery code";
  const error =
    s.fieldErrors.code || s.formError || (s.noInternet ? `${noInternetTitle}. ${noInternetSignIn}` : workspaceError);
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
          key={s.verification}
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
      <Box style={loginUI.actions}>
        <Action
          primary
          busy={busy}
          title={busy ? "Signing in…" : "Verify and sign in"}
          disabled={!s.codeReady}
          onPress={() => void submit()}
        />
        <Action
          title={authenticator ? "Use a recovery code" : "Use an authenticator code"}
          disabled={busy}
          onPress={() => s.changeVerification(authenticator ? "recovery" : "authenticator")}
        />
        <Action quiet title="Back to sign in" disabled={busy} onPress={s.back} />
      </Box>
    </LoginFrame>
  );
}
