import { Action, ui } from "./ConnectUI";
import { Box, Text, TextInput } from "./GluestackUI";
import LoginFrame, { LoginHeading, loginUI } from "./LoginFrame";
import PasswordInput from "./PasswordInput";
import { copy } from "./copy";
import { oldPasswordText, passwordRequirement } from "./features/auth/passwordRules";
import { useJoinInvitation } from "./features/auth/useJoinInvitation";

export default function JoinInvitation({ server, initialLink = "", onSignIn }: {
  server: string;
  initialLink?: string;
  onSignIn: (email?: string, created?: boolean) => void;
}) {
  const {
    link, setLink, card, accountExists: existing, name, setName, password, setPassword,
    repeat, setRepeat, busy, errors, message, submit, openSignIn,
  } = useJoinInvitation({ server, initialLink, onSignIn });
  const error = message || (errors.link
    ? "Paste the full invitation link for this Workspace server."
    : oldPasswordText(errors) || errors.name);
  return (
    <LoginFrame>
      <Box style={loginUI.form}>
        <LoginHeading title={card ? "Join " + card.companyName : "Use an invitation link"}
          description={card
            ? `${card.email} · ${card.role}`
            : initialLink ? "Review the invitation from your email." :
              "Open the email link in a browser to join there, or paste it here."} />
        {!card ? (
          <TextInput style={loginUI.input} accessibilityLabel="Workspace invitation link" secureTextEntry
            autoComplete="off" importantForAutofill="no" textContentType="none"
            autoCapitalize="none" autoCorrect={false} editable={!busy} value={link}
            onChangeText={setLink} placeholder="Paste invitation link" />
        ) : existing ? (
          <Text style={copy.text}>Sign in with the invited email to accept or decline.</Text>
        ) : (
          <>
            <Text style={loginUI.label}>Your name</Text>
            <TextInput style={loginUI.input} accessibilityLabel="Your name" autoComplete="name"
              maxLength={120} editable={!busy} value={name} onChangeText={setName} />
            <Text style={loginUI.label}>New password</Text>
            <PasswordInput style={loginUI.input} accessibilityLabel="New password" autoComplete="new-password"
              editable={!busy} value={password} onChangeText={setPassword} />
            <Text style={copy.text}>{passwordRequirement}</Text>
            <Text style={loginUI.label}>Repeat password</Text>
            <PasswordInput style={loginUI.input} accessibilityLabel="Repeat password" autoComplete="new-password"
              editable={!busy} value={repeat} onChangeText={setRepeat} />
          </>
        )}
        {!!error && <Text accessibilityRole="alert" style={ui.error}>{error}</Text>}
        <Action primary busy={busy}
          title={existing ? "Sign in to answer" : card ? "Create account and accept" : "Review invitation"}
          onPress={() => void submit()} />
        <Action title="Back to sign in" disabled={busy} onPress={openSignIn} />
      </Box>
    </LoginFrame>
  );
}
