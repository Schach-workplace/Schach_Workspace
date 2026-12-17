import { endNativeCallAudio, nativeCallOwnsAudio } from "./callsNative/activeCall";
import { activeIosCallKitCoordinator } from "./callsNative/iosCallKitState";
import {
  NOOP_NATIVE_CALL_BRIDGE,
  type NativeCallBridge,
} from "../../shared/communication/callReconnect";

type NetworkModule = {
  addNetworkStateListener?: (listener: (state: { type?: string; isConnected?: boolean }) => void) => { remove(): void };
};

/**
 * The T033 native call bridge. Network changes come from expo-network: a
 * change of network type or connectivity (Wi-Fi to cellular) feeds the shared
 * reconnect state machine, which retries a waiting renewal at once.
 *
 * A handoff ends the system call of exactly the named call (Android Telecom,
 * T030; iOS CallKit, T031); another call that rings or runs is untouched.
 * The other reports stay no-ops: the system call simply stays active during a
 * reconnect, and any other end leaves the call, which ends the system call
 * like the Leave button does.
 */
export function nativeCallBridge(load: () => Promise<NetworkModule> = () => import("expo-network") as Promise<NetworkModule>): NativeCallBridge {
  return {
    ...NOOP_NATIVE_CALL_BRIDGE,
    reportHandedOff(callId) {
      if (nativeCallOwnsAudio(callId)) endNativeCallAudio("moved");
      activeIosCallKitCoordinator()?.movedAway(callId);
    },
    onNetworkChange(listener) {
      let closed = false;
      let subscription: { remove(): void } | undefined;
      void load()
        .then((network) => {
          if (closed || typeof network.addNetworkStateListener !== "function") return;
          let last: string | undefined;
          subscription = network.addNetworkStateListener((state) => {
            // Only a waiting renewal reacts, so an extra call is harmless.
            const key = `${state.type ?? ""}:${state.isConnected ?? ""}`;
            if (key === last) return;
            last = key;
            listener();
          });
        })
        .catch(() => {});
      return () => {
        closed = true;
        subscription?.remove();
      };
    },
  };
}
