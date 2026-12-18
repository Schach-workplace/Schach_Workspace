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
  /** The camera was on and waits for the foreground or the full call screen. */
  cameraPaused: boolean;
  notice: string;
}

export interface InterruptionController {
  handle(event: InterruptionEvent): Promise<void>;
  /** The app or tab moved to the foreground (true) or background (false). */
  foreground(visible: boolean): Promise<void>;
  /**
   * T041.01: the call screen was minimized (true) or opened again (false).
   * The camera is paused meanwhile, unless the person turns it on in the card.
   */
  minimized(minimized: boolean): Promise<void>;
  /** The person toggled the microphone or camera themselves (call it from the toggles). */
  userChanged(device: "microphone" | "camera"): void;
  /**
   * The camera state changed; while in the background or minimized a camera
   * that came on by itself (for example a delayed camera start) is turned off
   * again and comes back later.
   */
  cameraChanged(): Promise<void>;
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
export const PUSH_TO_TALK_NOTICE = "The interruption ended. Your microphone stays off until you hold to talk.";

/** What the controller needs of the T028 participant reporter. */
export type InterruptionReporter = Pick<CallReporter, "report">;

export interface InterruptionOptions {
  /**
   * The reporter of the current reservation, injected as is (T028's reporter
   * or a getter returning the current one), read when reporting.
   */
  reporter?: InterruptionReporter | (() => InterruptionReporter | undefined);
  /** Push to talk is on: an interruption never ends with an open microphone. */
  pushToTalk?: () => boolean;
  onState: (state: InterruptionState) => void;
}

/**
 * Pauses and restores media around interruptions. The camera is turned off
 * in the background (no background camera capture, and both phone systems
 * stop it anyway) and while the call is minimized, where the person cannot
 * see that they are on camera. It comes back on when the app and the call
 * screen are both back, if it was on before.
 */
export function createInterruptionController(
  target: InterruptionTarget,
  options: InterruptionOptions,
): InterruptionController {
  const current: InterruptionState = { interrupted: false, background: false, cameraPaused: false, notice: "" };
  let micBefore = false;
  let micTouched = false;
  // Why the camera is paused, and for each reason whether it was on before
  // and whether the person has chosen since.
  type Pause = { before: boolean; touched: boolean };
  const pauses: { background?: Pause; minimized?: Pause } = {};
  const all = () => [pauses.background, pauses.minimized].filter((p): p is Pause => !!p);
  const emit = () => {
    current.cameraPaused = all().some((p) => p.before && !p.touched);
    options.onState({ ...current });
  };
  const quietly = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      return true;
    } catch {
      return false;
    }
  };
  // One camera change at a time: minimizing and returning quickly ends right.
  let camera: Promise<unknown> = Promise.resolve();
  const setCamera = (on: boolean) => (camera = camera.then(() => quietly(() => target.setCameraEnabled(on))));
  const pause = (reason: keyof typeof pauses) => {
    const before = target.cameraEnabled();
    pauses[reason] = { before, touched: false };
    return before;
  };
  /** Whether the camera comes back now that `reason` is over. */
  const resume = (reason: keyof typeof pauses) => {
    const ended = pauses[reason];
    delete pauses[reason];
    if (!ended?.before || ended.touched) return false;
    const other = all().find((p) => !p.touched);
    if (other) other.before = true;
    return !other;
  };
  const reporter = () => (typeof options.reporter === "function" ? options.reporter() : options.reporter);
  const reassert = () => {
    if (target.connected()) void reporter()?.report("media_active");
  };
  return {
    state: () => ({ ...current }),
    userChanged(device) {
      if (device === "microphone") micTouched = true;
      else {
        for (const p of all()) p.touched = true;
        emit();
      }
    },
    async minimized(minimized) {
      if (minimized === !!pauses.minimized) return;
      const change = minimized ? pause("minimized") : resume("minimized");
      emit();
      if (change) await setCamera(!minimized);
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
        if (options.pushToTalk?.()) notice = PUSH_TO_TALK_NOTICE;
        else if (event.shouldResume && (await quietly(() => target.setMicrophoneEnabled(true)))) notice = RESUMED_NOTICE;
        else notice = NOT_RESUMED_NOTICE;
      }
      current.notice = current.background ? CAMERA_PAUSED_NOTICE : notice;
      emit();
      reassert();
    },
    async cameraChanged() {
      const paused = pauses.background ?? (pauses.minimized?.touched ? undefined : pauses.minimized);
      if (!paused || !target.cameraEnabled()) return;
      // The call wanted the camera (it came on by itself): back later.
      if (!paused.touched) paused.before = true;
      if (current.background) current.notice = CAMERA_PAUSED_NOTICE;
      emit();
      await setCamera(false);
    },
    async foreground(visible) {
      if (visible === !current.background) return;
      if (!visible) {
        current.background = true;
        const on = pause("background");
        if (on) current.notice = CAMERA_PAUSED_NOTICE;
        emit();
        if (on) await setCamera(false);
        return;
      }
      current.background = false;
      if (current.notice === CAMERA_PAUSED_NOTICE) current.notice = "";
      const back = resume("background");
      emit();
      if (back) await setCamera(true);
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
