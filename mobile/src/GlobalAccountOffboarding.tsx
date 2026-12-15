import { useRef, useState } from "react";
import { client } from "./client";
import { Action } from "./ConnectUI";
import { useExecutionGuard } from "./execution";
import { SectionHeading, StatusNotice, Surface } from "./MobileUI";
import { PeopleField } from "./PeopleControls";
import { useWorkspace } from "./Workspace";

export default function GlobalAccountOffboarding({ userId }: { userId: string }) {
  const w = useWorkspace();
  const actor = w.session?.user;
  const guard = useExecutionGuard(userId);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  const eligible = w.foreground && !!w.work && actor?.isPlatformAdmin &&
    actor.id !== userId && w.work.people.some((person) => person.id === userId);
  if (!eligible) return null;

  async function offboard() {
    if (running.current || text !== "OFFBOARD" || done) return;
    const current = guard();
    const generation = client.generation;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await client.request(`/admin/users/${encodeURIComponent(userId)}/offboard`, "POST", {});
      if (current() && generation === client.generation) {
        setDone(true);
        setText("");
        await w.refresh();
      }
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : "Global offboarding failed.");
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  }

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
          <PeopleField label="Type OFFBOARD to confirm" value={text} onChange={setText} disabled={busy} />
          <Action title="Offboard from every company" disabled={text !== "OFFBOARD"} busy={busy}
            onPress={() => void offboard()} />
        </>
      )}
      {!!error && <StatusNotice tone="error">{error}</StatusNotice>}
    </Surface>
  );
}
