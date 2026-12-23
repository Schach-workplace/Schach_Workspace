// M3-T04.2: remembers every record that opens, also from a list, a chat or a notification.
// For the app layout: one call, inside of the workspace provider.
import { usePathname } from "expo-router";
import { useEffect } from "react";
import { openedFromAddress, openedRecently } from "./openedRecently";
import { useSearchData } from "./useSearchData";

export function useRememberOpened() {
  const address = usePathname();
  const { live, scope } = useSearchData();
  useEffect(() => {
    const record = live ? openedFromAddress(address) : null;
    if (record) void openedRecently.remember(scope, record);
  }, [address, live, scope]);
}
