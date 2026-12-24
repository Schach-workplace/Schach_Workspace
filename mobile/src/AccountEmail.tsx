import { Action, ui } from "./ConnectUI";
import { Text, TextInput } from "./GluestackUI";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";
import PasswordInput from "./PasswordInput";
import { useChangeEmail } from "./features/account/useChangeEmail";
import { useWorkspace } from "./Workspace";

// Mounted only for the current account scope. Pending requests are recovered
// from the server on foreground or restart. Credentials never enter a draft.
export default function AccountEmail() {
  const w = useWorkspace();
  const {
    status, readAgain, email, setEmail, password, setPassword, code, setCode,
    busy, message: error, saved, submit, startAgain,
  } = useChangeEmail({
    userId: w.session?.user.id,
    company: w.company,
    foreground: w.foreground,
    onChanged: async () => {
      await w.reloadSession();
      await w.refresh();
    },
  });
  if (!status?.enabled && !error) return null;
  return (
    <Surface>
      <SectionHeading title="Sign-in email" description={saved || w.session?.user.email} />
      {!!saved && <StatusNotice tone="success">Email changed. Use {saved} next time you sign in.</StatusNotice>}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      {!status && <Action title="Check email settings again" onPress={readAgain} />}
      {status?.enabled && (status.pendingEmail ? <>
        <Text style={ui.body}>Enter the six-digit code sent to {status.pendingEmail}. It expires in 15 minutes. Confirming signs out other devices.</Text>
        <Text style={ui.name}>Email verification code</Text>
        <TextInput accessibilityLabel="Email verification code" autoComplete="one-time-code"
          textContentType="oneTimeCode" keyboardType="number-pad" style={ui.input}
          editable={!busy} value={code} onChangeText={setCode} />
        <Action title="Confirm email change" busy={busy} disabled={code.length !== 6}
          onPress={() => void submit()} />
        <Action title="Request a different code" disabled={busy} onPress={startAgain} />
      </> : status.mailAvailable ? <>
        <Text style={ui.name}>New email address</Text>
        <TextInput accessibilityLabel="New email address" keyboardType="email-address" autoCapitalize="none"
          autoCorrect={false} value={email} onChangeText={setEmail} editable={!busy} style={ui.input} />
        <Text style={ui.name}>Current password for email change</Text>
        <PasswordInput accessibilityLabel="Current password for email change" autoComplete="current-password"
          textContentType="password" editable={!busy} value={password} onChangeText={setPassword} />
        <Action title="Send verification code" busy={busy} disabled={!email.trim() || !password}
          onPress={() => void submit()} />
      </> : <StatusNotice>Email verification is unavailable on this server.</StatusNotice>)}
    </Surface>
  );
}
