import { useEffect, useRef, useState } from 'react';
import { AWAY_LIMIT_MS } from '../../../shared/awayTime';

const hidden = () => document.visibilityState === 'hidden';

/**
 * Tells a short absence from a long one. `left`: hidden for the whole limit. `back`: visible again; `cleared` says
 * whether `left` came before. A browser can stop the timers of a hidden tab, so the time counts on return too.
 */
export function watchAway({ left, back }: { left: () => void; back: (cleared: boolean) => void }) {
  let since = hidden() ? Date.now() : null;
  // A tab that opened in the background never showed anything.
  let cleared = since !== null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const leave = () => {
    if (cleared) return;
    cleared = true;
    left();
  };
  const changed = () => {
    clearTimeout(timer);
    if (hidden()) {
      since ??= Date.now();
      timer = setTimeout(leave, AWAY_LIMIT_MS);
      return;
    }
    if (since === null) return;
    if (Date.now() - since >= AWAY_LIMIT_MS) leave();
    since = null;
    const was = cleared;
    cleared = false;
    back(was);
  };
  document.addEventListener('visibilitychange', changed);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', changed);
  };
}

interface AwayRead {
  /** Everything that the answer depends on: person, company, page. */
  scope: string;
  /** A read or an access check is still running. */
  busy: boolean;
  /** After a long absence: forget the company data. */
  clear: () => void;
  /** Back after a long absence: read everything again. */
  load: () => void;
  /** Back after a short absence: ask again while the page stays. */
  recheck: () => Promise<unknown>;
}

/**
 * `foreground`: the company data may show. `quiet`: the person is back after a short absence, and the check runs behind
 * the page. It counts only for the page that asked.
 */
export function useAwayRead({ scope, busy, ...now }: AwayRead) {
  const [foreground, setForeground] = useState(() => !hidden());
  const [check, setCheck] = useState<{ scope: string; answered: boolean } | null>(null);
  const latest = useRef(now);
  latest.current = now;
  useEffect(
    () =>
      watchAway({
        left: () => {
          setForeground(false);
          setCheck(null);
          latest.current.clear();
        },
        back: (cleared) => {
          setForeground(true);
          if (cleared) return latest.current.load();
          const mine = { scope, answered: false };
          setCheck(mine);
          void latest.current
            .recheck()
            .catch(() => {})
            .then(() => setCheck((old) => (old === mine ? { scope, answered: true } : old)));
        },
      }),
    [scope],
  );
  useEffect(() => {
    if (check?.answered && !busy) setCheck(null);
  }, [check, busy]);
  return { foreground, quiet: check?.scope === scope };
}
