import { useCallback, useEffect, useRef, useState } from "react";
import { client } from "./client";
import {
  featureUnavailableMessage,
  parseCommunicationReadiness,
  readinessPath,
  type CommunicationReadiness,
  type ReadinessFeature,
} from "../../shared/communication/readiness";

/** The server caches probe results for 5 s, so re-reading sooner learns nothing new. */
export const READINESS_RECHECK_MS = 5000;

/**
 * Server-reported calling, scanning and push readiness for one company.
 * `readiness` is null while unknown or unreadable; the server endpoints stay
 * fail-closed. `admit(feature)` re-reads readiness (at most once per cache
 * window) before an action is blocked, so a dependency an operator has fixed
 * unblocks on the next press without reopening the screen.
 */
export function useCommunicationReadiness(company: string, enabled = true) {
  const key = client.endpoint + "|" + company;
  const [state, setState] = useState<{ key: string; value: CommunicationReadiness | null }>({
    key: "",
    value: null,
  });
  const latest = useRef<{ key: string; value: CommunicationReadiness | null; at: number }>({
    key: "",
    value: null,
    at: 0,
  });
  const inFlight = useRef<{ key: string; promise: Promise<CommunicationReadiness | null> } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(
    (force: boolean): Promise<CommunicationReadiness | null> => {
      if (!company) return Promise.resolve(null);
      const known = latest.current;
      if (!force && known.key === key && Date.now() - known.at < READINESS_RECHECK_MS)
        return Promise.resolve(known.value);
      if (inFlight.current?.key === key) return inFlight.current.promise;
      const generation = client.generation;
      const promise = client
        .request<unknown>(readinessPath(company))
        .then(parseCommunicationReadiness)
        .catch(() => null)
        .then((value) => {
          if (inFlight.current?.promise === promise) inFlight.current = null;
          if (generation !== client.generation) return null;
          latest.current = { key, value, at: Date.now() };
          if (alive.current) setState({ key, value });
          return value;
        });
      inFlight.current = { key, promise };
      return promise;
    },
    [company, key],
  );

  useEffect(() => {
    if (enabled && company) void load(true);
  }, [enabled, company, load]);

  const readiness = state.key === key ? state.value : null;
  const admit = useCallback(
    async (feature: ReadinessFeature) => {
      if (!featureUnavailableMessage(readiness, feature)) return true;
      // Unknown readiness never blocks.
      return !featureUnavailableMessage(await load(false), feature);
    },
    [readiness, load],
  );
  return { readiness, admit };
}
