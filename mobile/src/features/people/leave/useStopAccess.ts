// M11-T17.1: ends the access to this company at once. The work stays with the person; nothing is handed over.
import { useRef, useState } from "react";
import { businessAttemptGeneration } from "../../../businessAttempts";
import { client } from "../../../client";
import { usePeopleResult, type PeoplePerson } from "../../../people";
import { useWorkspace } from "../../shell/WorkspaceProvider";

/** @param person as the server has the person now */
export function useStopAccess(person: Pick<PeoplePerson, "id" | "membershipVersion"> | undefined) {
  const w = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = usePeopleResult<boolean>();
  const pending = useRef(false);

  /** @param onDone the access has ended, before the lists are read again */
  async function stop(onDone?: () => void) {
    if (!person || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure(null);
    const generation = client.generation;
    const authority = businessAttemptGeneration();
    try {
      await client.request("/companies/" + w.company + "/people/" + person.id, "PATCH", {
        active: false,
        expectedVersion: person.membershipVersion,
      });
      if (generation === client.generation && authority === businessAttemptGeneration()) {
        setDone(true);
        onDone?.();
        await w.refresh();
      }
    } catch (e) {
      setFailure(e);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { busy, failure, done: !!done, stop, clearFailure: () => setFailure(null) };
}
