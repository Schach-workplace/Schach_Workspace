import {
  NOOP_NATIVE_CALL_BRIDGE,
  type NativeCallBridge,
} from '../../../shared/communication/callReconnect';

interface NetworkInformationLike {
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

/**
 * The browser side of the T033 call bridge. A browser has no system call
 * UI to report to; it only feeds network changes (online, connection type)
 * and audio device changes into the shared reconnect state machine.
 */
export function webCallBridge(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
  nav: { connection?: NetworkInformationLike; mediaDevices?: NetworkInformationLike } = navigator as never,
): NativeCallBridge {
  return {
    ...NOOP_NATIVE_CALL_BRIDGE,
    onNetworkChange(listener) {
      const connection = nav.connection;
      target.addEventListener('online', listener);
      connection?.addEventListener?.('change', listener);
      return () => {
        target.removeEventListener('online', listener);
        connection?.removeEventListener?.('change', listener);
      };
    },
    onAudioRouteChange(listener) {
      const devices = nav.mediaDevices;
      const changed = () => listener('unknown');
      devices?.addEventListener?.('devicechange', changed);
      return () => devices?.removeEventListener?.('devicechange', changed);
    },
  };
}
