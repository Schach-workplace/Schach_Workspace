import { useState } from "react";
import { Redirect } from "expo-router";
import { useWorkspace } from "../features/shell/WorkspaceProvider";
import { ForgotScreen } from "../features/auth/ForgotScreen";
import { JoinInviteScreen } from "../features/auth/JoinInviteScreen";
import { NewPasswordScreen } from "../features/auth/NewPasswordScreen";
import { SignInScreen } from "../features/auth/SignInScreen";
import { TwoStepCodeScreen } from "../features/auth/TwoStepCodeScreen";
import { useSignIn, type SignIn } from "../features/auth/useSignIn";
import { useFeedback } from "../feedback";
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
      return (
        <NewPasswordScreen
          key={received?.request}
          initialLink={received?.link}
          server={server}
          onSignIn={s.finishReset}
        />
      );
    case "forgot":
      return <Forgot form={s} />;
    case "code":
      return <TwoStepCodeScreen form={s} error={workspaceError} />;
    default:
      return <SignInScreen form={s} error={workspaceError} />;
  }
}

function Forgot({ form }: { form: SignIn }) {
  const [haveLink, setHaveLink] = useState(false);
  if (haveLink) return <NewPasswordScreen server={form.resetServer} onSignIn={form.finishReset} />;
  return (
    <ForgotScreen
      server={form.resetServer}
      initialEmail={form.email.includes("@") ? form.email : ""}
      onBack={form.finishReset}
      onHaveLink={() => setHaveLink(true)}
    />
  );
}
