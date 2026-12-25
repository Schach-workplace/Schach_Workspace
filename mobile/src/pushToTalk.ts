// Push-to-talk on the native client (Connect 2.0 T034.04). The capability
// check and the controller are shared (shared/communication/huddles.ts); this
// module is the one native input handler: a hold button drives press/release
// (HoldToTalk in features/calls/huddle) and the app leaving the foreground
// releases a held press.
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import {
  createPushToTalkController,
  supportsPushToTalk,
  type PushToTalkController,
  type PushToTalkMicrophone,
} from "../../shared/communication/huddles";

// The microphone switch push-to-talk drives is T032's device control
// (calls/devices/microphoneSwitch.ts, nativeMicrophoneSwitch), shared with the
// call's microphone button (batch 2 integration).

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
  microphone: PushToTalkMicrophone | undefined,
  active: boolean,
  appState: AppStateSource | undefined = AppState,
) {
  const [controller, setController] = useState<PushToTalkController | null>(null);
  useEffect(() => {
    if (!active || !microphone) {
      setController(null);
      return;
    }
    const created = createPushToTalkController(microphone);
    const stop = releaseOnBackground(created, appState);
    setController(created);
    return () => {
      stop();
      void created.dispose();
    };
  }, [active, microphone, appState]);
  useSyncExternalStore(
    controller ? controller.subscribe : noSubscription,
    () => (controller ? `${controller.enabled}:${controller.talking}` : ""),
  );
  return controller;
}
