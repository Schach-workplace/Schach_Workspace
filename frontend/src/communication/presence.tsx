import { useEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RealtimeConnection } from '../../../shared/communication/realtime';
import {
  TypingEmitter,
  followDraftTyping,
  presenceLabel,
  typingLabel,
} from '../../../shared/communication/presence';
import { readDraft, subscribeDraft, type DraftScope } from './drafts';
import { acquireRealtime } from './realtime';

// T025: presence and typing on the web. Both ride the shared v2 socket; where
// v2 is unavailable (v1 fallback, no WebSocket) nothing is shown or sent. The
// tab's own activity is reported by the socket lease (realtime.ts).

/**
 * The open conversation's live line: who is typing there, and for a direct
 * message the other person's presence. Typing is sent from the composer's
 * draft, so the composer itself needs no change.
 */
export function ConversationActivity({
  company,
  userId,
  room,
  draftScope,
  names,
  peerId,
  typingTarget,
}: {
  company: string;
  userId: string;
  room: string;
  draftScope: DraftScope;
  names: Record<string, string>;
  peerId?: string;
  typingTarget?: HTMLElement | null;
}) {
  const [connection, setConnection] = useState<RealtimeConnection | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const scope = useRef(draftScope);
  scope.current = draftScope;
  useEffect(() => {
    if (!room) return;
    const lease = acquireRealtime(company, userId);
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
  }, [company, userId, room, peerId]);
  if (!connection || connection.status !== 'open') return null;
  const typists = connection.typing.typists(room).map((id) => names[id] || 'Someone');
  const entry = peerId ? connection.presence.get(peerId) : undefined;
  const status = presenceLabel(entry);
  if (!typists.length && !status) return null;
  return (
    <div className="connect-activity" aria-live="polite">
      {status && (
        <span className={`connect-presence connect-presence-${entry?.status}`}>
          <span className="connect-presence-dot" aria-hidden="true" />
          {status}
        </span>
      )}
      {typists.length > 0 && <span className="connect-typing">{typingLabel(typists)}</span>}
      {typingTarget && typists.length > 0 && createPortal(
        <div className="connect-typing-indicator" aria-hidden="true" data-testid="conversation-typing-indicator">
          <span className="connect-typing-bubble"><span /><span /><span /></span>
        </div>,
        typingTarget,
      )}
    </div>
  );
}
