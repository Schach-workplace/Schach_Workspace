// T031: the small amount of app-wide iOS CallKit state other modules read.
// - `mode`: this device rings through CallKit (VoIP registration accepted by
//   the server in this session). The in-app incoming call screen then stays
//   hidden, so a call never rings twice.
// - `ringing`: CallKit calls ringing right now (a push can arrive before the
//   registration is confirmed at the next foreground).
// The scope reset (mobile/src/scope.ts, store "ios_callkit") ends every
// CallKit call and stops VoIP pushes on sign-out.
import { useSyncExternalStore } from "react";
import { iosCallKitNative } from "./iosCallKitNative";
import type { ScopeResetReason } from "../../../shared/communication/scopeReset";
import type { IosCallKitCoordinator } from "./iosCallKitCoordinator";

export interface IosCallKitSnapshot {
  mode: boolean;
  ringing: number;
}

let snapshot: IosCallKitSnapshot = { mode: false, ringing: 0 };
const listeners = new Set<() => void>();
let active: IosCallKitCoordinator | undefined;

function publish(next: IosCallKitSnapshot) {
  if (next.mode === snapshot.mode && next.ringing === snapshot.ringing) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

export function iosCallKitSnapshot() {
  return snapshot;
}

export function setIosCallKitMode(mode: boolean) {
  publish({ ...snapshot, mode });
}

export function setIosCallKitRinging(ringing: number) {
  publish({ ...snapshot, ringing: Math.max(0, ringing) });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while CallKit, not the in-app screen, presents incoming calls. */
export function useIosCallKitPresentsCalls() {
  return useSyncExternalStore(subscribe, () => snapshot.mode || snapshot.ringing > 0, () => false);
}

export function setActiveIosCallKit(coordinator: IosCallKitCoordinator | undefined) {
  active = coordinator;
}

/** The coordinator of the mounted host (the room bridge talks to it). */
export function activeIosCallKitCoordinator() {
  return active;
}

/**
 * CallKit owns the audio session of this call (answered through CallKit):
 * LiveKit's AudioSession must not stop it. Any other call, and a call that
 * failed before CallKit took it, is LiveKit's to stop.
 */
export function iosCallKitOwnsAudio(callId: string | undefined) {
  return !!callId && (active?.ownsAudio(callId) ?? false);
}

/**
 * Scope reset: sign-out ends every CallKit call and turns PushKit off (the
 * server deletes the VoIP registration with the session). A company switch or
 * a hard denial keeps ringing invitations: each one is revalidated with the
 * server, and the app's own active call already ends with the switch.
 */
export function resetIosCallKit(reason: ScopeResetReason) {
  if (reason !== "logout") return;
  if (active) active.signOut();
  else {
    try {
      iosCallKitNative()?.signOut();
    } catch {
      // The native module is optional; nothing rings without it.
    }
  }
  publish({ mode: false, ringing: 0 });
}
