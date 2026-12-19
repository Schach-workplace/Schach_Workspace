type Target = { company: string; meetingId: string; occurrenceId: string };
type Listener = (target: Target) => boolean;
const listeners = new Set<Listener>();

export function onActiveMeetingLobby(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Returns true only when the active meeting can open its own authorized lobby. */
export function openActiveMeetingLobby(target: Target) {
  return [...listeners].some((listener) => listener(target));
}
