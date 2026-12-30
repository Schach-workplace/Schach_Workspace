import { webEnv } from '@/webEnv';
import { useSyncExternalStore } from 'react';
import { useWorkspace } from '../store';
import {
  readAttempt,
  subscribeAttempts,
  type BusinessAttemptScope,
} from '../../../shared/business/attempts';
export * from '../../../shared/business/attempts';
export function useBusinessAttempt<T>(formId: string) {
  const store = useWorkspace();
  const scope: BusinessAttemptScope = {
    serverOrigin: (webEnv.VITE_API_URL ?? window.location.origin) + ':' + store.mode,
    companyId: store.companyId,
    userId: store.session?.user.id ?? '',
    formId,
  };
  const attempt = useSyncExternalStore(subscribeAttempts, () => readAttempt<T>(scope));
  return { scope, attempt };
}
export function businessKey() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();

  // LAN HTTP exposes getRandomValues even when randomUUID requires a secure context.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // UUID version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 9562 variant
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
