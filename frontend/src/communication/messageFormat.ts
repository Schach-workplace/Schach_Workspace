import { useEffect, useState } from 'react';
import { communicationRequest } from './api';
import {
  capabilityKey,
  composerFormat,
  parseMessageCapabilities,
  recallMessageCapabilities,
  rememberMessageCapabilities,
} from '../../../shared/communication/messageCapabilities';

/**
 * Connect 2.0 T021.01: the message format this client may send, negotiated
 * with GET connect/v2/capabilities. Until the server answers (or when it is
 * an older server) composers send legacy plain text without a format field.
 * The answer is kept in the shared store that resetConnectScope clears.
 */
export function useMessageFormat(companyId: string, userId: string, enabled: boolean): string | undefined {
  const key = capabilityKey({
    serverOrigin: import.meta.env.VITE_API_URL || window.location.origin,
    companyId,
    userId,
  });
  const [, setAnswered] = useState(0);
  useEffect(() => {
    if (!enabled || !companyId || recallMessageCapabilities(key)) return;
    const controller = new AbortController();
    communicationRequest<unknown>(companyId, '/connect/v2/capabilities', { signal: controller.signal })
      .then((raw) => {
        if (controller.signal.aborted) return;
        rememberMessageCapabilities(key, parseMessageCapabilities(raw));
        setAnswered((n) => n + 1);
      })
      .catch(() => {
        // An older server or a network error: keep sending plain text.
      });
    return () => controller.abort();
  }, [key, enabled, companyId]);
  return enabled ? composerFormat(recallMessageCapabilities(key)) : undefined;
}
