// Connect 2.0 T024.03: the web side of durable drafts and the offline queue.
// Mounted once by the workspace provider for the signed-in company and user:
// it attaches the scope (restoring it once from the browser vault), applies
// the tenant policy from connect/v2/capabilities, and flushes the queue on
// start, when the browser comes back online or the tab becomes visible, for
// every newly queued message and on an interval while anything waits.
import { useEffect } from 'react';
import { communicationRequest } from './api';
import { browserOfflineVault } from './offlineVault';
import {
  capabilityKey,
  parseMessageCapabilities,
  recallMessageCapabilities,
  rememberMessageCapabilities,
} from '../../../shared/communication/messageCapabilities';
import {
  offlineStore,
  roomCheckFromMeta,
  startOfflineRunner,
  type QueuedSend,
} from '../../../shared/communication/offline';

let configured = false;
/** Installs the browser vault once (null keeps everything in memory). */
export function configureWebOfflineStore() {
  if (configured) return;
  configured = true;
  offlineStore.configure(browserOfflineVault());
}

export const webServerOrigin = () => import.meta.env.VITE_API_URL || window.location.origin;

export function useOfflineQueue(companyId: string, userId: string, enabled: boolean, companyViewer = false) {
  useEffect(() => {
    if (!enabled || !companyId || !userId) return;
    configureWebOfflineStore();
    const ns = { serverOrigin: webServerOrigin(), companyId, userId };
    const key = capabilityKey(ns);
    let live = true;
    void offlineStore.attach(ns);
    const applyCapabilities = () => {
      const known = recallMessageCapabilities(key);
      if (!known) return false;
      offlineStore.setPolicy(known.offlineStorage);
      offlineStore.setFormats(['', ...known.messageFormats]);
      return true;
    };
    if (!applyCapabilities())
      communicationRequest<unknown>(companyId, '/connect/v2/capabilities')
        .then((raw) => {
          if (!live) return;
          rememberMessageCapabilities(key, parseMessageCapabilities(raw));
          applyCapabilities();
        })
        .catch((e) => {
          // An older server (404) has no durable policy: memory only. A
          // network error leaves the policy restored with the vault record.
          if (live && (e as { status?: number }).status) offlineStore.setPolicy(undefined);
        });
    const runner = startOfflineRunner(offlineStore, {
      async checkRoom(conversationId) {
        const meta = await communicationRequest<Parameters<typeof roomCheckFromMeta>[0]>(
          companyId,
          `/conversations/${encodeURIComponent(conversationId)}`,
        );
        return roomCheckFromMeta(meta, userId, companyViewer);
      },
      send(item: QueuedSend) {
        return communicationRequest(companyId, `/conversations/${encodeURIComponent(item.conversationId)}/messages`, {
          method: 'POST',
          body: item.payload,
        });
      },
      formats() {
        const known = recallMessageCapabilities(key);
        return known ? ['', ...known.messageFormats] : null;
      },
    });
    const online = () => {
      offlineStore.setOffline(false);
      void runner.kick();
    };
    const offline = () => offlineStore.setOffline(true);
    const visible = () => {
      if (document.visibilityState === 'visible') void runner.kick();
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) offlineStore.setOffline(true);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', visible);
    return () => {
      live = false;
      runner.stop();
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [companyId, userId, enabled, companyViewer]);
}
