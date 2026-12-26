// M7-T01.4: hears that something changed in the open chat and lets the history read it. The live
// connection carries only numbers and kinds, never a text: the messages are always read from the server.
// Every 15 seconds the chat also asks by itself, so that nothing is missed without a live connection.
import { useEffect, useEffectEvent, useRef } from "react";
import { Platform } from "react-native";
import { offlineStore } from "../../../../../shared/communication/offline";
import type { RealtimeHint, RealtimeSync } from "../../../../../shared/communication/realtime";
import { syncChanges } from "../../../../../shared/communication/receipts";
import { client } from "../../../client";
import { acquireRealtime, type RealtimeLease } from "../../../realtime";
import { chatPath, type OpenChat } from "./useSourceGuard";

export const POLL_MS = 15_000;
const RETRY_MS = 2000;

type HeaderSocket = new (
  url: string,
  protocols?: string[],
  options?: { headers: Record<string, string> },
) => WebSocket;

/** v1: the stream of one chat, for servers without the company socket. */
function openStream(root: string): WebSocket | null {
  if (!client.endpoint || !client.token) return null;
  const url = new URL(client.endpoint);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/api" + root + "/stream";
  return Platform.OS === "web"
    ? new WebSocket(url.href)
    : new (WebSocket as unknown as HeaderSocket)(url.href, undefined, {
        headers: { Authorization: "Bearer " + client.token },
      });
}

export interface RealtimeOptions {
  chat: OpenChat;
  history: {
    /** Read what is new. */
    reload(): void;
    /** Check everything that is loaded. */
    refetch(): void;
    /** The chat is not followed any more. */
    leave(): void;
  };
  /** Who has seen what may have changed. */
  onReceipts: () => void;
}

export function useConversationRealtime({ chat, history, onReceipts }: RealtimeOptions) {
  const { company, conversation, userId, foreground, onScreen = foreground } = chat;
  const root = chatPath(chat);
  const reload = useEffectEvent(() => history.reload());
  const refetch = useEffectEvent(() => history.refetch());
  const leave = useEffectEvent(() => history.leave());
  const receiptsChanged = useEffectEvent(() => onReceipts());

  // Back after a short absence: the chat is still there. Only what is new is read, and nothing is built again.
  const wasAway = useRef(false);
  useEffect(() => {
    if (!onScreen) wasAway.current = foreground;
    else if (wasAway.current) {
      wasAway.current = false;
      reload();
    }
  }, [onScreen, foreground]);

  // T024: a queued send the server just stored appears in the open room.
  useEffect(
    () =>
      offlineStore.onDelivered((item) => {
        if (item.companyId === company && item.conversationId === conversation) reload();
      }),
    [company, conversation],
  );

  useEffect(() => {
    if (!foreground || !conversation) return;
    let disposed = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let lease: RealtimeLease | null = null;
    const stops: (() => void)[] = [];
    void Promise.resolve().then(() => reload());
    const timer = setInterval(() => {
      reload();
      // Without gateway sync frames, seen-by is refreshed with the poll.
      if (!lease) receiptsChanged();
    }, POLL_MS);
    // One handler for v1 room-stream and v2 company-socket hints.
    const handle = (hint: RealtimeHint, seen: { last: number }) => {
      if (hint.conversationId !== conversation || !["ready", "changed", "refetch_required"].includes(hint.kind)) return;
      if (hint.kind === "changed") {
        if (!Number.isSafeInteger(hint.eventSequence) || hint.eventSequence! <= seen.last) return;
        seen.last = hint.eventSequence!;
      }
      if (hint.kind === "refetch_required") refetch();
      else reload();
    };
    const connect = () => {
      if (disposed) return;
      const opened = openStream(root);
      if (!opened) return;
      socket = opened;
      const seen = { last: 0 };
      opened.onmessage = (e) => {
        if (disposed) return;
        try {
          handle(JSON.parse(String(e.data)) as RealtimeHint, seen);
        } catch {}
      };
      opened.onclose = (e) => {
        if (disposed) return;
        if (e.code === 1008) refetch();
        retry = setTimeout(connect, RETRY_MS);
      };
      opened.onerror = () => opened.close();
    };
    // v2 (T015): follow this chat on the shared company socket, which
    // reconnects with backoff and turns revocation into refetch_required.
    // A 404 or failed upgrade falls back to the v1 stream.
    const fallback = () => {
      for (const stop of stops.splice(0)) stop();
      lease?.release();
      lease = null;
      connect();
    };
    if (typeof WebSocket !== "undefined") {
      lease = acquireRealtime(company);
      if (!lease || lease.connection.status === "unavailable") fallback();
      else {
        const seen = { last: 0 };
        // Baseline: the shared socket's last frame (it may be reused after
        // a release). Without one, the first frame counts as a change.
        let lastSync: RealtimeSync | null = lease.connection.sync ?? null;
        stops.push(
          lease.connection.subscribe(conversation, (hint) => {
            if (!disposed) handle(hint, seen);
          }),
          // T017.04: another device of this user read something (refetch
          // members, so this device's own read watermark converges) or
          // receipts this user may see changed (refetch seen-by).
          lease.connection.onSync((sync) => {
            if (disposed) return;
            const changed = syncChanges(lastSync, sync);
            lastSync = sync;
            if (changed.read) reload();
            if (changed.receipts) receiptsChanged();
          }),
          lease.connection.onStatus((status) => {
            if (!disposed && status === "unavailable") fallback();
          }),
        );
      }
    }
    return () => {
      disposed = true;
      clearInterval(timer);
      if (retry) clearTimeout(retry);
      socket?.close();
      for (const stop of stops.splice(0)) stop();
      lease?.release();
      leave();
    };
    // userId: another person never keeps the connection of the last one.
  }, [root, company, conversation, userId, foreground]);
}
