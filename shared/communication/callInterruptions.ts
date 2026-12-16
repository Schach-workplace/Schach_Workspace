// Interruptions during a call (Connect 2.0 T032.04), shared by web and
// native: a phone call, Siri or another app taking the audio (iOS
// AVAudioSession interruption, Android audio focus or a silenced recording),
// the app going to the background, and the tab hiding on the web.
//
// The microphone and camera the person had on are paused and restored when
// the interruption ends, unless the person changed them meanwhile. The
// device stays in the call (T028 counts a connected, listening device as
// media_active), so an interruption itself is not a participant report; when
// it ends while the room is connected, `media_active` is asserted again so a
// reconnect the device missed while suspended is mirrored to the server
// (the T028 reporter drops it when the state did not change).

import type { CallReporter } from "./callLifecycle";

export type InterruptionCause = "phone_call" | "system" | "audio_focus";

export type InterruptionEvent =
  | { type: "began"; cause: InterruptionCause }
  | { type: "ended"; shouldResume: boolean };

export interface InterruptionTarget {
  microphoneEnabled(): boolean;
  cameraEnabled(): boolean;
  setMicrophoneEnabled(enabled: boolean): Promise<unknown>;
  setCameraEnabled(enabled: boolean): Promise<unknown>;
  /** The room transport is connected now. */
  connected(): boolean;
}

export interface InterruptionState {
  interrupted: boolean;
  background: boolean;
  notice: string;
}

export interface InterruptionController {
  handle(event: InterruptionEvent): Promise<void>;
  /** The app or tab moved to the foreground (true) or background (false). */
  foreground(visible: boolean): Promise<void>;
  /** The person toggled the microphone or camera themselves. */
  userChanged(device: "microphone" | "camera"): void;
  state(): InterruptionState;
}

const CAUSE_TEXT: Record<InterruptionCause, string> = {
  phone_call: "a phone call",
  system: "a phone call, Siri or another app",
  audio_focus: "another app using audio",
};

export function interruptionNotice(cause: InterruptionCause) {
  return `Your microphone is paused by ${CAUSE_TEXT[cause]}. You are still in the call.`;
}

export const RESUMED_NOTICE = "Your microphone is back on.";
export const NOT_RESUMED_NOTICE = "The interruption ended. Unmute when you are ready to talk.";
export const CAMERA_PAUSED_NOTICE = "Your camera is paused while Workspace is in the background.";

/**
 * Pauses and restores media around interruptions. The camera is turned off
 * in the background (no background camera capture, and both phone systems
 * stop it anyway) and back on when the app returns, if it was on before.
 */
export function createInterruptionController(
  target: InterruptionTarget,
  options: { reporter?: CallReporter; onState: (state: InterruptionState) => void },
): InterruptionController {
  const current: InterruptionState = { interrupted: false, background: false, notice: "" };
  let micBefore = false;
  let micTouched = false;
  let cameraBefore = false;
  let cameraTouched = false;
  const emit = () => options.onState({ ...current });
  const quietly = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      return true;
    } catch {
      return false;
    }
  };
  const reassert = () => {
    if (target.connected()) void options.reporter?.report("media_active");
  };
  return {
    state: () => ({ ...current }),
    userChanged(device) {
      if (device === "microphone") micTouched = true;
      else cameraTouched = true;
    },
    async handle(event) {
      if (event.type === "began") {
        if (!current.interrupted) {
          micBefore = target.microphoneEnabled();
          micTouched = false;
        }
        current.interrupted = true;
        current.notice = interruptionNotice(event.cause);
        emit();
        // Shown as muted to the others instead of silent.
        if (target.microphoneEnabled()) await quietly(() => target.setMicrophoneEnabled(false));
        return;
      }
      if (!current.interrupted) return;
      current.interrupted = false;
      let notice = "";
      if (micBefore && !micTouched) {
        if (event.shouldResume && (await quietly(() => target.setMicrophoneEnabled(true)))) notice = RESUMED_NOTICE;
        else notice = NOT_RESUMED_NOTICE;
      }
      current.notice = current.background ? CAMERA_PAUSED_NOTICE : notice;
      emit();
      reassert();
    },
    async foreground(visible) {
      if (visible === !current.background) return;
      if (!visible) {
        current.background = true;
        cameraBefore = target.cameraEnabled();
        cameraTouched = false;
        if (cameraBefore) {
          current.notice = CAMERA_PAUSED_NOTICE;
          emit();
          await quietly(() => target.setCameraEnabled(false));
        } else emit();
        return;
      }
      current.background = false;
      if (current.notice === CAMERA_PAUSED_NOTICE) current.notice = "";
      emit();
      if (cameraBefore && !cameraTouched && !target.cameraEnabled()) await quietly(() => target.setCameraEnabled(true));
      reassert();
    },
  };
}

export type Orientation = "portrait" | "landscape";

export function orientationOf(width: number, height: number): Orientation {
  return width > height ? "landscape" : "portrait";
}

/**
 * Whether the call screen may rotate: while a video call or a shared screen
 * is shown, so a shared screen can be read sideways; other screens stay
 * upright.
 */
export function callMayRotate(input: { kind: string; remoteShare: boolean }) {
  return input.kind === "video" || input.remoteShare;
}
