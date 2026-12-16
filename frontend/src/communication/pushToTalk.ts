import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  createPushToTalkController,
  isPushToTalkKey,
  pushToTalkInputs,
  type PushToTalkController,
  type PushToTalkEnvironment,
  type PushToTalkInput,
  type PushToTalkMicrophone,
} from '../../../shared/communication/huddles';

/**
 * The web push-to-talk environment (T034.04): a page on a touch-only device
 * (coarse pointer and no fine pointer anywhere) does not get push-to-talk.
 */
export function webPushToTalkEnvironment(
  match: ((query: string) => boolean) | undefined = typeof window !== 'undefined' && window.matchMedia
    ? (query) => window.matchMedia(query).matches
    : undefined,
): PushToTalkEnvironment {
  if (!match) return {};
  return { touchOnly: match('(pointer: coarse)') && !match('(any-pointer: fine)') };
}

export function webPushToTalkInputs(): PushToTalkInput[] {
  return pushToTalkInputs('web', webPushToTalkEnvironment());
}

/**
 * T032 seam: the only place push-to-talk touches the microphone. The T032
 * device-control layer replaces this adapter at merge (its microphone switch
 * keeps the chosen input device and the mute state in one place).
 */
export function pushToTalkMicrophone(participant: {
  setMicrophoneEnabled(enabled: boolean): Promise<unknown>;
} | undefined): PushToTalkMicrophone {
  return {
    setMicrophoneEnabled: (enabled) => participant?.setMicrophoneEnabled(enabled),
  };
}

/** One controller per call; a held press is released on unmount. */
export function usePushToTalk(microphone: PushToTalkMicrophone | undefined): PushToTalkController | undefined {
  const controller = useMemo(() => (microphone ? createPushToTalkController(microphone) : undefined), [microphone]);
  useEffect(() => () => void controller?.dispose(), [controller]);
  return controller;
}

/** Re-renders on push-to-talk changes (enabled, talking). */
export function usePushToTalkState(controller: PushToTalkController | undefined) {
  const subscribe = useMemo(
    () => (listener: () => void) => controller?.subscribe(listener) ?? (() => undefined),
    [controller],
  );
  const enabled = useSyncExternalStore(subscribe, () => !!controller?.enabled);
  const talking = useSyncExternalStore(subscribe, () => !!controller?.talking);
  return { enabled, talking };
}

/**
 * The web input handler: hold Space (outside text fields) to talk. Losing
 * focus or hiding the page releases the press, so the microphone never stays
 * open behind another window.
 */
export function usePushToTalkKeyboard(controller: PushToTalkController | undefined, active: boolean) {
  useEffect(() => {
    if (!controller || !active) return;
    const down = (event: KeyboardEvent) => {
      if (!controller.enabled || !isPushToTalkKey(event)) return;
      event.preventDefault();
      void controller.press();
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || !controller.talking) return;
      event.preventDefault();
      void controller.release();
    };
    const release = () => void controller.release();
    const hidden = () => {
      if (document.visibilityState === 'hidden') release();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', hidden);
      release();
    };
  }, [controller, active]);
}
