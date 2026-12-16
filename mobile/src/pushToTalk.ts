// Push-to-talk on the native client (Connect 2.0 T034.04). The capability
// check and the controller are shared (shared/communication/huddles.ts); this
// module is the one native input handler: a hold button drives press/release
// (PushToTalkControls in Calls.tsx) and the app leaving the foreground
// releases a held press.
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import {
  createPushToTalkController,
  supportsPushToTalk,
  type PushToTalkController,
  type PushToTalkMicrophone,
} from "../../shared/communication/huddles";

/** The part of a LiveKit local participant push-to-talk switches. */
export interface PushToTalkParticipant {
  setMicrophoneEnabled(enabled: boolean): Promise<unknown>;
}

/**
 * T032 seam: the microphone switch push-to-talk drives. Today it is the
 * LiveKit local participant; at merge the T032 device-control layer replaces
 * this adapter (and only this adapter) with its microphone control, so
 * device selection, mute state and push-to-talk agree.
 */
export function pushToTalkMicrophone(participant: PushToTalkParticipant): PushToTalkMicrophone {
  return { setMicrophoneEnabled: (enabled) => participant.setMicrophoneEnabled(enabled) };
}

/** Push-to-talk is offered only where the platform supports it. */
export function nativePushToTalkSupported(os: string) {
  return supportsPushToTalk(os);
}

export interface AppStateSource {
  addEventListener(type: "change", listener: (state: string) => void): { remove(): void };
}

/** Releases a held press when the app leaves the foreground. */
export function releaseOnBackground(controller: PushToTalkController, appState: AppStateSource | undefined) {
  const subscription = appState?.addEventListener?.("change", (state) => {
    if (state !== "active") void controller.release();
  });
  return () => subscription?.remove();
}

const noSubscription = () => () => {};

/**
 * One push-to-talk controller per call while `active`, disposed with the
 * call (a held press is released). The component re-renders on press,
 * release and toggle.
 */
export function usePushToTalk(
  participant: PushToTalkParticipant | undefined,
  active: boolean,
  appState: AppStateSource | undefined = AppState,
) {
  const [controller, setController] = useState<PushToTalkController | null>(null);
  useEffect(() => {
    if (!active || !participant) {
      setController(null);
      return;
    }
    const created = createPushToTalkController(pushToTalkMicrophone(participant));
    const stop = releaseOnBackground(created, appState);
    setController(created);
    return () => {
      stop();
      void created.dispose();
    };
  }, [active, participant, appState]);
  useSyncExternalStore(
    controller ? controller.subscribe : noSubscription,
    () => (controller ? `${controller.enabled}:${controller.talking}` : ""),
  );
  return controller;
}
