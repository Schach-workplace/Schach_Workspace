// T030.03: the active call and the OS. When Android Telecom accepts the call
// (core-telecom), Telecom owns audio focus, the audio mode and the route
// (earpiece, speaker, Bluetooth, wired headset); LiveKit's own AudioSession
// is then not started, so there is exactly one owner. Without the bridge
// (older builds, no Telecom) the previous path is used unchanged: the
// generated SchachCallService foreground service and LiveKit's AudioSession.
import { nativeCallMirror } from "../../../shared/communication/nativeCallMirror";
import { nativeCalls, onNativeAudio, onNativeCallAction, type NativeAudioRoute, type NativeAudioState } from "./bridge";

let owner: string | null = null;

/**
 * Registers the call with Telecom (or adopts the native incoming call that
 * was answered). Returns true when Telecom owns audio for it.
 */
export async function beginNativeCallAudio(companyId: string, callId: string, kind: string, outgoing: boolean): Promise<boolean> {
  const module = nativeCalls();
  if (!module) return false;
  try {
    const owned = await module.startCall(callId, companyId, kind === "video" ? "video" : "audio", "Workplace call", outgoing);
    owner = owned ? callId : null;
    if (owned) nativeCallMirror.set({ callId, companyId, state: "active" });
    return owned;
  } catch {
    owner = null;
    return false;
  }
}

export function nativeCallOwnsAudio(callId?: string) {
  return owner !== null && (callId === undefined || owner === callId);
}

/** Ends the Telecom call of the active call room (leave, end, failure, sign-out). */
export function endNativeCallAudio(reason = "ended") {
  const callId = owner;
  if (!callId) return;
  owner = null;
  nativeCallMirror.delete(callId);
  void nativeCalls()?.endCall(callId, reason).catch(() => {});
}

/** The subset of a LiveKit room the session binding needs. */
export interface SessionRoom {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
}

export interface SessionDeps {
  setActive(callId: string): void;
  setMicrophone(enabled: boolean): Promise<unknown>;
  microphoneEnabled(): boolean;
  onAction: typeof onNativeCallAction;
  onAudio: typeof onNativeAudio;
  /** M10-T08: tells the locked page and the notice what the room knows. The room decides, they only show it. */
  report?(state: RoomReport): void;
  /** The names of the other people in the call. */
  others?(): string[];
}

export interface RoomReport {
  /** The other person; "" with nobody or with several. */
  name: string;
  microphoneOff: boolean;
  weakNetwork: boolean;
}

// LiveKit RoomEvent values (plain strings, as in shared/communication).
const CONNECTED = "connected";
const LOCAL_TRACK_PUBLISHED = "localTrackPublished";
const RECONNECTING = "reconnecting";
const RECONNECTED = "reconnected";
const REPORTED = [
  CONNECTED, LOCAL_TRACK_PUBLISHED, RECONNECTING, RECONNECTED, "trackMuted", "trackUnmuted", "participantConnected",
];

/**
 * Mirrors the call room onto the Telecom call: active once connected with
 * local media; a hang-up from the OS (a headset button, a car, the
 * notification) leaves the call through the room. Mute follows only a change
 * of Telecom's own mute state (a headset, a car, the system UI toggled it):
 * an audio event for anything else (a route change, a new device, the first
 * state) never touches the microphone, so it can never un-mute a person who
 * muted in the app. Returns the cleanup.
 */
export function bindNativeCallSession(room: SessionRoom, callId: string, hangUp: () => void, deps: SessionDeps): () => void {
  let active = false;
  const markActive = () => {
    if (active) return;
    active = true;
    deps.setActive(callId);
  };
  room.on(CONNECTED, markActive);
  room.on(LOCAL_TRACK_PUBLISHED, markActive);
  let weakNetwork = false;
  const report = () => {
    if (!deps.report) return;
    const others = deps.others?.() ?? [];
    deps.report({
      name: others.length === 1 ? others[0]! : "",
      microphoneOff: !deps.microphoneEnabled(),
      weakNetwork,
    });
  };
  const weak = () => void (weakNetwork = true);
  const strong = () => void (weakNetwork = false);
  room.on(RECONNECTING, weak);
  room.on(RECONNECTED, strong);
  for (const event of REPORTED) room.on(event, report);
  const stopActions = deps.onAction((action) => {
    if (action.callId !== callId) return;
    if (action.action === "hangup") hangUp();
    // The locked page asks; the room mutes and tells the result, so both places always show the same.
    if (action.action === "mute" || action.action === "unmute")
      void deps.setMicrophone(action.action === "unmute").then(report, report);
  });
  let osMuted: boolean | undefined;
  const stopAudio = deps.onAudio((state) => {
    if (!state.owned) return;
    const previous = osMuted;
    osMuted = state.muted;
    if (previous === state.muted) return; // not a mute toggle (route, devices)
    if (state.muted) {
      // Telecom muted (or starts muted): muting is always safe.
      if (deps.microphoneEnabled()) void deps.setMicrophone(false).catch(() => {});
    } else if (previous === true && !deps.microphoneEnabled()) {
      // Telecom's own unmute toggle, after Telecom muted.
      void deps.setMicrophone(true).catch(() => {});
    }
  });
  return () => {
    room.off(CONNECTED, markActive);
    room.off(LOCAL_TRACK_PUBLISHED, markActive);
    room.off(RECONNECTING, weak);
    room.off(RECONNECTED, strong);
    for (const event of REPORTED) room.off(event, report);
    stopActions();
    stopAudio();
  };
}

export interface RouteChoice {
  route: NativeAudioRoute;
  label: string;
  selected: boolean;
}

const LABELS: Record<NativeAudioRoute, string> = {
  earpiece: "Use earpiece",
  speaker: "Use speaker",
  bluetooth: "Use Bluetooth audio",
  wired_headset: "Use wired headset",
  streaming: "Use streaming device",
};
const ORDER: readonly NativeAudioRoute[] = ["earpiece", "speaker", "wired_headset", "bluetooth", "streaming"];

/** The route buttons to show: exactly the endpoints the OS reports now. */
export function routeChoices(state: NativeAudioState): RouteChoice[] {
  if (!state.owned) return [];
  return ORDER.filter((route) => state.available.includes(route)).map((route) => ({
    route,
    label: LABELS[route],
    selected: state.current === route,
  }));
}

/** Asks Telecom for a route; the OS reports the result as an audio event. */
export async function requestNativeRoute(route: NativeAudioRoute) {
  const module = nativeCalls();
  if (!module) return false;
  try {
    return await module.requestAudioRoute(route);
  } catch {
    return false;
  }
}
