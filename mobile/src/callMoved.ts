import type { CallMovedSource } from "../../shared/communication/callReconnect";
import { acquireRealtime } from "./realtime";

/**
 * T033: this user's call_moved frames over the shared company socket, leased
 * only while the call screen listens. Without a socket nothing arrives; the
 * provider removal and the renewal's handed_off answer end the moved call.
 */
export function callMovedSource(company: string): CallMovedSource {
  return (listener) => {
    const lease = acquireRealtime(company);
    const off = lease?.connection.onCallMoved?.(listener);
    return () => {
      off?.();
      lease?.release();
    };
  };
}
