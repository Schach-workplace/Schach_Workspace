// M11-T17.1 (G-PEOPLE-C26, D-PEOPLE-02): the platform admin closes the account of a person in every company, after
// typing the exact word.
import { useRef, useState } from "react";
import { client } from "../../../client";
import { useExecutionGuard } from "../../../execution";
import { useWorkspace } from "../../shell/WorkspaceProvider";

export const CLOSE_WORD = "OFFBOARD";

export function useCloseAccount(userId: string) {
  const w = useWorkspace();
  const actor = w.session?.user;
  const guard = useExecutionGuard(userId);
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);

  async function close(onDone?: () => void) {
    if (running.current || word !== CLOSE_WORD || done) return;
    const current = guard();
    const generation = client.generation;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await client.request(`/admin/users/${encodeURIComponent(userId)}/offboard`, "POST", {});
      if (current() && generation === client.generation) {
        setDone(true);
        setWord("");
        onDone?.();
        await w.refresh();
      }
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : "Global offboarding failed.");
    } finally {
      running.current = false;
      if (current()) setBusy(false);
    }
  }
  return {
    /** Only the platform admin, for somebody of this company, and not for the own account. */
    allowed:
      w.foreground &&
      !!w.work &&
      !!actor?.isPlatformAdmin &&
      actor.id !== userId &&
      w.work.people.some((person) => person.id === userId),
    word,
    setWord,
    matches: word === CLOSE_WORD,
    busy,
    done,
    error,
    close,
  };
}
