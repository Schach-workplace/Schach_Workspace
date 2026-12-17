import { useCallback, useEffect, useState } from 'react';

/**
 * Full screen for the call screen around `element` (the whole dialog, so
 * mute, share and Leave stay available). Unsupported browsers (iPhone
 * Safari, embedded views without permission) get `supported: false`.
 */
export function useFullscreen(element: () => HTMLElement | null) {
  const [on, setOn] = useState(false);
  const [problem, setProblem] = useState('');
  const supported = typeof document !== 'undefined' && !!document.fullscreenEnabled;
  useEffect(() => {
    const changed = () => setOn(!!document.fullscreenElement);
    changed();
    // Escape ends full screen and nothing else: the call dialog would take it
    // as "close", which leaves the call.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !document.fullscreenElement) return;
      event.preventDefault();
      event.stopPropagation();
      void document.exitFullscreen().catch(() => undefined);
    };
    document.addEventListener('fullscreenchange', changed);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      window.removeEventListener('keydown', escape, true);
    };
  }, []);
  const toggle = useCallback(async () => {
    setProblem('');
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await element()?.requestFullscreen();
    } catch {
      setProblem('Your browser did not allow full screen.');
    }
  }, [element]);
  return { supported, on, problem, toggle };
}
