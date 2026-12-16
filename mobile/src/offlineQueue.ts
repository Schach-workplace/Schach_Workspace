// Connect 2.0 T024.03: the native side of durable drafts and the offline
// queue. Mounted once by the workspace provider for the signed-in company and
// user: it installs the sealed vault, attaches the scope (restoring it once),
// applies the tenant policy from connect/v2/capabilities and flushes the queue
// on start, for every newly queued message and on an interval while anything
// waits. The workspace passes enabled = foreground && authorized, so returning
// to the foreground restarts the runner, which flushes at start (no second
// AppState listener). There is no background send: iOS and Android only run
// this while the app is open.
import { useEffect } from "react";
import { client } from "./client";
import {
  capabilityKey,
  parseMessageCapabilities,
  recallMessageCapabilities,
  rememberMessageCapabilities,
} from "../../shared/communication/messageCapabilities";
import { offlineStore, roomCheckFromMeta, startOfflineRunner } from "../../shared/communication/offline";

let configured: Promise<void> | null = null;
/**
 * Installs the native vault once, before any scope is attached (a restore must
 * read the vault). Loaded lazily so screens and tests that never send do not
 * load the native crypto and file modules.
 */
export function configureNativeOfflineStore(): Promise<void> {
  return (configured ??= import("./offlineVault")
    .then((m) => offlineStore.configure(m.nativeOfflineVault()))
    .catch(() => offlineStore.configure(null)));
}

const path = (companyId: string, conversationId: string) =>
  `/companies/${encodeURIComponent(companyId)}/conversations/${encodeURIComponent(conversationId)}`;

export function useOfflineQueue(companyId: string, userId: string, enabled: boolean, companyViewer = false) {
  useEffect(() => {
    if (!enabled || !companyId || !userId || !client.endpoint) return;
    const ns = { serverOrigin: client.endpoint, companyId, userId };
    const key = capabilityKey(ns);
    let live = true;
    let runner: ReturnType<typeof startOfflineRunner> | null = null;
    const applyCapabilities = () => {
      const known = recallMessageCapabilities(key);
      if (!known) return false;
      offlineStore.setPolicy(known.offlineStorage);
      offlineStore.setFormats(["", ...known.messageFormats]);
      return true;
    };
    void configureNativeOfflineStore().then(() => {
      if (!live) return;
      void offlineStore.attach(ns);
      if (!applyCapabilities())
        client
          .requestCapabilities<unknown>(companyId)
          .then((raw) => {
            if (!live) return;
            rememberMessageCapabilities(key, parseMessageCapabilities(raw));
            applyCapabilities();
          })
          .catch((e) => {
            // An older server has no durable policy (memory only); a network
            // error keeps the policy restored with the vault record.
            if (live && (e as { status?: number }).status) offlineStore.setPolicy(undefined);
          });
      runner = startOfflineRunner(offlineStore, {
        async checkRoom(conversationId) {
          const meta = await client.request<Parameters<typeof roomCheckFromMeta>[0]>(path(companyId, conversationId));
          return roomCheckFromMeta(meta, userId, companyViewer);
        },
        send: (item) => client.request(path(companyId, item.conversationId) + "/messages", "POST", item.payload),
        formats() {
          const known = recallMessageCapabilities(key);
          return known ? ["", ...known.messageFormats] : null;
        },
      });
    });
    return () => {
      live = false;
      runner?.stop();
    };
  }, [companyId, userId, enabled, companyViewer]);
}
