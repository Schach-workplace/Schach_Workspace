import { useEffect, useState } from "react";

export function useDeviceOffline() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let active = true;
    let observedChange = false;
    let subscription: { remove: () => void } | undefined;
    // Older development builds may lack this native module. The request error
    // path still gives a connection message when that build cannot send a query.
    void import("expo-network").then(async (network) => {
      if (!active) return;
      subscription = network.addNetworkStateListener(({ isConnected }) => {
        observedChange = true;
        if (active) setOffline(isConnected === false);
      });
      const state = await network.getNetworkStateAsync();
      if (active && !observedChange) setOffline(state.isConnected === false);
    }).catch(() => {});
    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);
  return offline;
}
