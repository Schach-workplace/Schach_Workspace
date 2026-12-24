// The logic is in features/people/access/usePersonAccess.ts, for this view and for the new page.
import { Action } from "./ConnectUI";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";
import type { Person } from "./Workspace";
import { confirmAction } from "./confirmAction";
import { usePasswordLink } from "./features/people/access/usePersonAccess";

export default function EmployeePasswordReset({ person }: { person: Person }) {
  const { available, busy, message, error, send } = usePasswordLink(person);
  const ask = () =>
    confirmAction({
      title: "Send password reset link?",
      description: `Send a single-use link to ${person.email}. Resetting signs ${person.name} out on all devices.`,
      confirmLabel: "Send reset link",
    });
  return (
    <Surface>
      <SectionHeading title="Employee password reset" description={available ? person.email : "Requires email delivery."} />
      {!!message && <StatusNotice tone="success">{message}</StatusNotice>}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
      <Action title="Send reset link" disabled={!available} busy={busy} onPress={() => void send(ask)} />
    </Surface>
  );
}
