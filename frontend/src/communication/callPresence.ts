import { useSyncExternalStore } from 'react';

// Whether this tab currently shows a call room, wherever it was opened from
// (Connect or the global incoming host). Mirrors the native host, which does
// not ring over an active call.
let open = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export function holdWebCall(): () => void {
  open++;
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    open--;
    emit();
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useWebCallActive(): boolean {
  return useSyncExternalStore(subscribe, () => open > 0);
}
