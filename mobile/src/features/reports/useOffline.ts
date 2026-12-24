import { isOffline } from "../shell/PageFrame";
import { useConnection } from "../shell/useConnection";

/** True only when the phone itself has no internet, not when the server does not answer. */
export function useOffline(): boolean {
  const { strip } = useConnection();
  return isOffline(strip) && !strip?.server;
}
