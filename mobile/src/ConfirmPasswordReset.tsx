import { Text, TextInput, Box } from "./GluestackUI";
import { Action, ui } from "./ConnectUI";
import { copy as copyStyle } from "./copy";
import PasswordInput from "./PasswordInput";
import { LoginHeading, loginUI } from "./LoginFrame";
import { oldPasswordText, passwordRequirement } from "./features/auth/passwordRules";
import { useNewPassword } from "./features/auth/usePasswordReset";

export default function ConfirmPasswordReset({
  server,
  initialLink = "",
  onSignIn,
}: {
  server: string;
  initialLink?: string;
  onSignIn: () => void;
}) {
  const {
    link, setLink, password, setPassword, repeat, setRepeat, busy, done, errors, message, submit,
  } = useNewPassword({ server, initialLink });
  const error = message || (errors.link
    ? "Paste the complete reset link from this Workspace server."
    : oldPasswordText(errors));

  return (
    <Box style={loginUI.form}>
      <LoginHeading
        title={done ? "Password changed" : "Choose a new password"}
        description={
          done
            ? undefined
            : initialLink ? "Changing your password signs you out on every device." :
              "Open your reset email in a browser or paste its link here. Changing your password signs you out on every device."
        }
      />
      {done ? (
        <Box style={[loginUI.status, loginUI.success]}>
          <Text
            style={copyStyle.text}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            Sign in with your new password.
          </Text>
        </Box>
      ) : (
        <>
          <Box style={loginUI.field}>
            <Text style={loginUI.label}>Emailed reset link</Text>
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
              style={[ui.input, loginUI.input]}
            />
          </Box>
          <Box style={loginUI.field}>
            <Text style={loginUI.label}>New password</Text>
            <Text style={ui.subtitle}>{passwordRequirement}</Text>
            <PasswordInput
              accessibilityLabel="New password"
              accessibilityHint={passwordRequirement}
              value={password}
              onChangeText={setPassword}
              editable={!busy}
              autoComplete="new-password"
              textContentType="newPassword"
              style={loginUI.input}
            />
          </Box>
          <Box style={loginUI.field}>
            <Text style={loginUI.label}>Repeat new password</Text>
            <PasswordInput
              accessibilityLabel="Repeat new password"
              value={repeat}
              onChangeText={setRepeat}
              editable={!busy}
              autoComplete="new-password"
              textContentType="newPassword"
              style={loginUI.input}
            />
          </Box>
          {!!error && (
            <Text
              style={[ui.error, loginUI.feedback]}
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
            >
              {error}
            </Text>
          )}
          <Action
            primary
            busy={busy}
            title={busy ? "Changing password…" : "Change password"}
            disabled={!link.trim() || !password || !repeat}
            onPress={() => void submit()}
          />
        </>
      )}
      <Action
        title="Sign in"
        primary={done}
        quiet={!done}
        centered
        disabled={busy}
        onPress={onSignIn}
      />
    </Box>
  );
}
