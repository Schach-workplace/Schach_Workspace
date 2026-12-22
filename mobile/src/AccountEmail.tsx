import { useEffect, useRef, useState } from "react";
import { Action, ui } from "./ConnectUI";
import { Text, TextInput } from "./GluestackUI";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";
import PasswordInput from "./PasswordInput";
import { client } from "./client";
import { useWorkspace } from "./Workspace";

interface EmailStatus {
  enabled: boolean;
  mailAvailable: boolean;
  pendingEmail?: string;
}

// Mounted only for the current account scope. Pending requests are recovered
// from the server on foreground or restart. Credentials never enter a draft.
export default function AccountEmail() {
  const w = useWorkspace();
  const [status, setStatus] = useState<EmailStatus>();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const expectedUserId = w.session?.user.id;
  const generation = client.generation;
  useEffect(() => {
    let live = true;
    void client.request<EmailStatus>("/auth/email")
      .then((value) => { if (live) setStatus(value); })
      .catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [attempt]);

  async function submit() {
    if (!status?.enabled || pending.current || !w.foreground || !expectedUserId ||
      generation !== client.generation) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      if (status.pendingEmail) {
        if (!/^\d{6}$/.test(code)) return;
        const result = await client.request<{ email: string }>("/auth/email/confirm", "POST", {
          expectedUserId, code,
        });
        if (generation !== client.generation) return;
        setSaved(result.email);
        setStatus({ ...status, pendingEmail: undefined });
        try {
          await w.reloadSession();
          await w.refresh();
        } catch {
          setError("Email changed. Reopen Workspace to refresh your account details.");
        }
      } else {
        if (!status.mailAvailable || !email.trim() || !password) return;
        const result = await client.request<{ pendingEmail: string }>("/auth/email/request", "POST", {
          expectedUserId, companyId: w.company, email: email.trim(), currentPassword: password,
        });
        setStatus({ ...status, pendingEmail: result.pendingEmail });
        setSaved("");
        setEmail("");
      }
    } catch (e) {
      const { code: reason, message } = e as { code?: string; message: string };
      setError(message);
      if (reason === "email_change_disabled") setStatus({ ...status, enabled: false });
      if (reason === "email_code_attempts_exceeded" || reason === "email_unavailable")
        setStatus({ ...status, pendingEmail: undefined });
    } finally {
      setPassword("");
      setCode("");
      setBusy(false);
      pending.current = false;
    }
  }
  if (!status?.enabled && !error) return null;
  return (
    <Surface>
      <SectionHeading title="Sign-in email" description={saved || w.session?.user.email} />
      {!!saved && <StatusNotice tone="success">Email changed. Use {saved} next time you sign in.</StatusNotice>}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      {!status && <Action title="Check email settings again" onPress={() => {
        setError("");
        setAttempt((n) => n + 1);
      }} />}
      {status?.enabled && (status.pendingEmail ? <>
        <Text style={ui.body}>Enter the six-digit code sent to {status.pendingEmail}. It expires in 15 minutes. Confirming signs out other devices.</Text>
        <Text style={ui.name}>Email verification code</Text>
        <TextInput accessibilityLabel="Email verification code" autoComplete="one-time-code"
          textContentType="oneTimeCode" keyboardType="number-pad" style={ui.input}
          editable={!busy} value={code} onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))} />
        <Action title="Confirm email change" busy={busy} disabled={code.length !== 6}
          onPress={() => void submit()} />
        <Action title="Request a different code" disabled={busy} onPress={() => {
          setEmail(status.pendingEmail ?? "");
          setCode("");
          setError("");
          setStatus({ ...status, pendingEmail: undefined });
        }} />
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
