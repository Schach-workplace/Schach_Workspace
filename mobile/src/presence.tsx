import { useEffect, useReducer, useRef, useState } from "react";
import type { RealtimeConnection } from "../../shared/communication/realtime";
import { TypingEmitter, followDraftTyping, presenceLabel, typingLabel } from "../../shared/communication/presence";
import { readDraft, subscribeDraft, type DraftScope } from "./conversationDrafts";
import { Box, Text } from "./GluestackUI";
import { acquireRealtime } from "./realtime";

// T025: the open conversation's live line on mobile: who is typing there and,
// for a direct message, the other person's presence. Typing is sent from the
// composer's draft, so the composer itself needs no change. Without the v2
// socket (v1 fallback) nothing is shown or sent. Device activity is reported
// by the shared socket from the app state (see realtime.ts).

export function ConversationActivity({
  company,
  room,
  draftScope,
  names,
  peerId,
}: {
  company: string;
  room: string;
  draftScope: DraftScope;
  names: Record<string, string>;
  peerId?: string;
}) {
  const [connection, setConnection] = useState<RealtimeConnection | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const scope = useRef(draftScope);
  scope.current = draftScope;
  useEffect(() => {
    if (!room) return;
    const lease = acquireRealtime(company);
    if (!lease) return;
    const live = lease.connection;
    setConnection(live);
    const emitter = new TypingEmitter((target, state) => live.sendTyping(target, state));
    const leave = followDraftTyping(subscribeDraft, () => readDraft(scope.current).body, emitter, room);
    const offTyping = live.typing.onChange((changed) => {
      if (changed === room) refresh();
    });
    const offPresence = live.presence.onChange(refresh);
    // Shown only while the socket is open: a closed or v1 connection cannot
    // update it, so it is hidden rather than shown stale.
    const offStatus = live.onStatus(refresh);
    const unwatch = peerId ? live.watchPresence([peerId]) : () => {};
    return () => {
      leave();
      offTyping();
      offPresence();
      offStatus();
      unwatch();
      lease.release();
      setConnection(null);
    };
  }, [company, room, peerId]);
  if (!connection || connection.status !== "open") return null;
  const typists = connection.typing.typists(room).map((id) => names[id] || "Someone");
  const status = presenceLabel(peerId ? connection.presence.get(peerId) : undefined);
  if (!typists.length && !status) return null;
  const line = [status, typingLabel(typists)].filter(Boolean).join(" · ");
  return (
    <Box accessibilityLiveRegion="polite" style={{ paddingHorizontal: 12, paddingBottom: 4 }}>
      <Text style={{ fontSize: 12, color: "#6b7486" }}>{line}</Text>
    </Box>
  );
}
