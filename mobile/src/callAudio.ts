// Who owns the phone's audio session (Connect 2.0 T041). iOS has one session
// for the whole app: expo-audio switches its category when a voice note plays
// or records, and deactivates it 100 ms after one is paused or stops. During a
// call either would silence the person for everyone else while the call still
// shows the microphone on. So a call holds the audio: voice notes stop before
// it starts, and none plays or records until it ends.
//
// No native imports: chat screens use this in builds without calling too.
import { useSyncExternalStore } from "react";

/** expo-audio's delayed deactivation, with a margin. */
const SETTLE_MS = 250;

let holder: object | undefined;
/** Stops something using the audio; false when it was not using it. */
type AudioUser = () => Promise<boolean> | boolean;
const users = new Set<AudioUser>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

export const CALL_AUDIO_PLAY = "You can play voice notes after the call.";
export const CALL_AUDIO_RECORD = "You can record voice notes after the call.";

export function callHoldsAudio() {
  return holder !== undefined;
}

/**
 * Takes the audio for a call; resolves when every voice note has stopped and
 * its delayed deactivation has passed, so the call's session can start.
 */
export async function holdCallAudio() {
  // A new holder each time: a release still pending from the last call must
  // not take the audio from this one.
  const free = !holder;
  holder = {};
  if (free) emit();
  const stopped = await Promise.all(
    [...users].map(async (stop) => {
      try {
        return await stop();
      } catch {
        return true;
      }
    }),
  );
  if (stopped.some(Boolean)) await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

/** Gives the audio back once `stopping` (the call's session) is done. A call started meanwhile keeps it. */
export function releaseCallAudio(stopping: Promise<unknown>) {
  const held = holder;
  const release = () => {
    if (held === undefined || holder !== held) return;
    holder = undefined;
    emit();
  };
  void stopping.then(release, release);
}

/** Registers a voice note in progress; returns the function that removes it. */
export function stopForCall(stop: AudioUser) {
  users.add(stop);
  return () => void users.delete(stop);
}

export function useCallHoldsAudio() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, callHoldsAudio);
}
