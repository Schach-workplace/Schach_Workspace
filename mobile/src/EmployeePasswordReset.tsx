import { useEffect, useRef, useState } from "react";
import { Action } from "./ConnectUI";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";
import { useWorkspace, type Person } from "./Workspace";
import { client } from "./client";
import { confirmAction } from "./confirmAction";
import { useExecutionGuard } from "./execution";

export default function EmployeePasswordReset({ person }: { person: Person }) {
  const w = useWorkspace();
  const guard = useExecutionGuard(JSON.stringify([person.id, person.email, person.membershipVersion]));
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    let live = true;
    void client.publicRequest<{ available: boolean }>(client.endpoint, "/auth/password-reset")
      .then((r) => { if (live) setAvailable(r.available); })
      .catch(() => { if (live) setError("Unable to check email delivery."); });
    return () => { live = false; };
  }, []);
  async function send() {
    if (!available || pending.current) return;
    const current = guard();
    pending.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const confirmed = await confirmAction({
        title: "Send password reset link?",
        description: `Send a single-use link to ${person.email}. Resetting signs ${person.name} out on all devices.`,
        confirmLabel: "Send reset link",
      });
      if (!confirmed || !current()) return;
      const result = await client.request<{ message: string }>(
        `/companies/${encodeURIComponent(w.company)}/people/${encodeURIComponent(person.id)}/password-reset`, "POST", {});
      if (current()) setMessage(result.message);
    } catch (e) {
      if (current()) setError((e as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Surface>
      <SectionHeading title="Employee password reset" description={available ? person.email : "Requires email delivery."} />
      {!!message && <StatusNotice tone="success">{message}</StatusNotice>}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      <Action title="Send reset link" disabled={!available} busy={busy} onPress={() => void send()} />
    </Surface>
  );
}
