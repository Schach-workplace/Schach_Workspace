import {
  NOOP_NATIVE_CALL_BRIDGE,
  type NativeCallBridge,
} from "../../shared/communication/callReconnect";

type NetworkModule = {
  addNetworkStateListener?: (listener: (state: { type?: string; isConnected?: boolean }) => void) => { remove(): void };
};

/**
 * The T033 native call bridge until the platform call integrations are
 * merged. System call UI reports (Android ConnectionService, T030; iOS
 * CallKit, T031) are no-ops here and are wired at merge by replacing these
 * members. Network changes come from expo-network: a change of network type
 * or connectivity (Wi-Fi to cellular) feeds the shared reconnect state
 * machine, which retries a waiting renewal at once.
 */
export function nativeCallBridge(load: () => Promise<NetworkModule> = () => import("expo-network") as Promise<NetworkModule>): NativeCallBridge {
  return {
    ...NOOP_NATIVE_CALL_BRIDGE,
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
