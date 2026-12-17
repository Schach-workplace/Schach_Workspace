import type { CallMovedSource } from '../../../shared/communication/callReconnect';
import { acquireRealtime } from './realtime';

/**
 * T033: this user's call_moved frames over the shared company socket. The
 * socket is leased only while a call screen listens; without WebSockets (or
 * on an older server) nothing arrives and the provider removal plus the
 * renewal's handed_off answer end the moved call instead.
 */
export function callMovedSource(company: string, user: string): CallMovedSource {
  return (listener) => {
    const lease = acquireRealtime(company, user);
    const off = lease?.connection.onCallMoved?.(listener);
    return () => {
      off?.();
      lease?.release();
    };
  };
}
