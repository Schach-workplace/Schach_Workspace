import { useLayoutEffect, useRef, useState } from "react";
import { client } from "./client";

// The containing form is keyed by company, account and resource. An OS
// confirmation can outlive that form. Never continue a write in another scope.
export function useAdminAction() {
  const mounted = useRef(false);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function run(work: (current: () => boolean) => Promise<void>) {
    if (!mounted.current || pending.current) return;
    pending.current = true;
    const generation = client.generation;
    const current = () => mounted.current && generation === client.generation;
    setBusy(true);
    setError("");
    try {
      await work(current);
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : "The action failed. Try again.");
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return { busy, error, setError, run };
}
