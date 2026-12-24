// The logic is in features/people/leave/useCloseAccount.ts, for this view and for the new page.
import { Action } from "./ConnectUI";
import { useCloseAccount } from "./features/people/leave/useCloseAccount";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";
import { PeopleField } from "./PeopleControls";

export default function GlobalAccountOffboarding({ userId }: { userId: string }) {
  const { allowed, word, setWord, matches, busy, done, error, close } = useCloseAccount(userId);
  if (!allowed) return null;

  return (
    <Surface>
      <SectionHeading
        title="Global offboarding"
        description="Platform operators can suspend this account, end its sessions and revoke access in every company."
      />
      <StatusNotice>
        Transfer company and conversation ownership first. Complete any required handover separately.
      </StatusNotice>
      {done ? (
        <StatusNotice tone="success">Account suspended and access revoked in every company.</StatusNotice>
      ) : (
        <>
          <PeopleField label="Type OFFBOARD to confirm" value={word} onChange={setWord} disabled={busy} />
          <Action title="Offboard from every company" disabled={!matches} busy={busy} onPress={() => void close()} />
        </>
      )}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
    </Surface>
  );
}
