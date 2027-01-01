import { useCallback, useEffect, useRef, useState } from "react";

// Each occurrence sheet is keyed to its access scope. A slow read must not
// overwrite the post-mutation refresh or delay a different panel's updates.
export function useMeetingPoll<T>(read: () => Promise<T>, interval: number, describe: (error: unknown) => string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const generation = useRef({ id: 0 });
  const pending = useRef(false);
  const active = useRef(false);
  const apply = useCallback((update: (before: T) => T) => {
    generation.current.id++;
    pending.current = false;
    setData((before) => before === null ? null : update(before));
  }, []);
  const refresh = useCallback(
    async (force = true) => {
      if (!active.current || (pending.current && !force)) return;
      const id = ++generation.current.id;
      pending.current = true;
      try {
        const next = await read();
        if (id !== generation.current.id) return;
        setData(next);
        setError("");
        setDenied(false);
      } catch (e) {
        if (id !== generation.current.id) return;
        const status = (e as { status?: number } | null)?.status;
        if (status === 401 || status === 403 || status === 404) {
          setData(null);
          setDenied(true);
        }
        setError(describe(e));
      } finally {
        if (id === generation.current.id) pending.current = false;
      }
    },
    [read, describe],
  );
  useEffect(() => {
    active.current = true;
    const cycle = generation.current;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void refresh();
    });
    const timer = setInterval(() => void refresh(false), interval);
    return () => {
      cancelled = true;
      active.current = false;
      cycle.id++;
      clearInterval(timer);
    };
  }, [refresh, interval]);
  return { data, error, denied, refresh, apply };
}
