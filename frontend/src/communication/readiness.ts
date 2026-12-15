import { useCallback, useEffect, useRef, useState } from 'react';
import { communicationRequest } from './api';
import {
  parseCommunicationReadiness,
  type CommunicationReadiness,
} from '../../../shared/communication/readiness';

/** The server caches probe results for 5 s, so re-reading sooner learns nothing new. */
export const READINESS_RECHECK_MS = 5000;

export type ReadinessRecheck = () => Promise<CommunicationReadiness | null>;

/**
 * Server-reported readiness for the current company (null while unknown or
 * unreadable). It refreshes when the window regains focus or becomes visible,
 * and `recheck` lets a gated control re-read before keeping itself blocked.
 */
export function useCommunicationReadiness(company: string) {
  const [state, setState] = useState<{ company: string; value: CommunicationReadiness | null }>({
    company: '',
    value: null,
  });
  const latest = useRef<{ company: string; value: CommunicationReadiness | null; at: number }>({
    company: '',
    value: null,
    at: 0,
  });
  const inFlight = useRef<{
    company: string;
    promise: Promise<CommunicationReadiness | null>;
  } | null>(null);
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
      if (!force && known.company === company && Date.now() - known.at < READINESS_RECHECK_MS)
        return Promise.resolve(known.value);
      if (inFlight.current?.company === company) return inFlight.current.promise;
      const promise = communicationRequest<unknown>(company, '/communication/readiness')
        .then(parseCommunicationReadiness)
        .catch(() => null)
        .then((value) => {
          if (inFlight.current?.promise === promise) inFlight.current = null;
          latest.current = { company, value, at: Date.now() };
          if (alive.current) setState({ company, value });
          return value;
        });
      inFlight.current = { company, promise };
      return promise;
    },
    [company],
  );

  useEffect(() => {
    if (!company) return;
    void load(true);
    const refresh = () => {
      if (document.visibilityState !== 'hidden') void load(false);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [company, load]);

  const recheck = useCallback<ReadinessRecheck>(() => load(false), [load]);
  return { readiness: state.company === company ? state.value : null, recheck };
}
