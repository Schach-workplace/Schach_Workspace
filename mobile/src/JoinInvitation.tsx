import { useEffect, useRef, useState } from "react";
import { Action, ui } from "./ConnectUI";
import { Box, Text, TextInput } from "./GluestackUI";
import { client } from "./client";
import LoginFrame, { LoginHeading, loginUI } from "./LoginFrame";
import PasswordInput from "./PasswordInput";
import { newPasswordProblem, passwordRequirement } from "../../shared/auth/password";
import { workspaceRoleLabels } from "../../shared/workspaceNavigation";
import { workspaceLinkToken } from "../../shared/auth/workspaceLink";
import { copy } from "./copy";

type Preview = {
  invitation: { email: string; companyName: string; role: string; invitedByName?: string };
  accountExists: boolean;
};

export default function JoinInvitation({ server, initialLink = "", onSignIn }: {
  server: string;
  initialLink?: string;
  onSignIn: (email?: string, created?: boolean) => void;
}) {
  const [link, setLink] = useState(initialLink);
  const [reviewed, setReviewed] = useState<{ token: string; preview: Preview } | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function run() {
    if (pending.current) return;
    const token = reviewed?.token ?? workspaceLinkToken(link, server, "invitation");
    if (!token) { setError("Paste the full invitation link for this Workspace server."); return; }
    if (reviewed) {
      const problem = newPasswordProblem(password) || (password !== confirmation ? "The two passwords do not match." : "");
      if (!name.trim() || problem) {
        setError(problem || "Enter your name.");
        return;
      }
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      if (!reviewed) {
        const preview = await client.publicRequest<Preview>(server, "/invitations/preview", "POST", { token });
        if (mounted.current) { setReviewed({ token, preview }); setLink(""); }
      } else {
        const result = await client.publicRequest<{ email: string }>(server, "/invitations/join", "POST", {
          token, name: name.trim(), password,
        });
        if (mounted.current) {
          setReviewed(null);
          setPassword("");
          setConfirmation("");
          onSignIn(result.email, true);
        }
      }
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const invitation = reviewed?.preview.invitation;
  const existing = reviewed?.preview.accountExists;
  return (
    <LoginFrame>
      <Box style={loginUI.form}>
        <LoginHeading title={invitation ? "Join " + invitation.companyName : "Use an invitation link"}
          description={invitation
            ? `${invitation.email} · ${workspaceRoleLabels[invitation.role] ?? invitation.role}`
            : initialLink ? "Review the invitation from your email." :
              "Open the email link in a browser to join there, or paste it here."} />
        {!invitation ? (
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
              editable={!busy} value={confirmation} onChangeText={setConfirmation} />
          </>
        )}
        {!!error && <Text accessibilityRole="alert" style={ui.error}>{error}</Text>}
        <Action primary busy={busy}
          title={existing ? "Sign in to answer" : invitation ? "Create account and accept" : "Review invitation"}
          onPress={() => existing ? onSignIn(invitation?.email) : void run()} />
        <Action title="Back to sign in" disabled={busy} onPress={() => onSignIn(invitation?.email)} />
      </Box>
    </LoginFrame>
  );
}
