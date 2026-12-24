// M7-T02.6 (T025): the live line of an open chat: who is typing there and, in a direct message, the status of
// the other person. Typing is sent from the draft, so the message box itself knows nothing of it. Without the
// v2 socket nothing is shown or sent. What this phone reports about itself comes from the shared socket (realtime.ts).
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import {
  TypingEmitter,
  followDraftTyping,
  presenceLabel,
  typingLabel,
  type PresenceEntry,
} from "../../../../../shared/communication/presence";
import type { RealtimeConnection } from "../../../../../shared/communication/realtime";
import { readDraft, subscribeDraft, type DraftScope } from "../../../conversationDrafts";
import { acquireRealtime } from "../../../realtime";

export interface ActivityOptions {
  company: string;
  /** The open chat; "" while none is open. */
  room: string;
  /** The text that this person writes there. */
  draftScope: DraftScope;
  names: Record<string, string>;
  /** The other person of a direct message. */
  peerId?: string;
}
export interface Activity {
  /** The names of the people who are typing, longest first. */
  typists: string[];
  /** "Alex is typing…", "" when nobody is. */
  typing: string;
  /** "Online", "In a call", "Last seen …"; "" when it is not known. */
  status: string;
  /** The status itself, for a page with its own words. */
  presence?: PresenceEntry;
}

const QUIET: Activity = { typists: [], typing: "", status: "" };

/** Follows one chat on the shared socket until the returned function is called. */
function followActivity(
  company: string,
  room: string,
  peerId: string | undefined,
  readBody: () => string,
  onConnection: (connection: RealtimeConnection | null) => void,
  onChange: () => void,
): (() => void) | undefined {
  if (!room) return undefined;
  const lease = acquireRealtime(company);
  if (!lease) return undefined;
  const live = lease.connection;
  onConnection(live);
  const emitter = new TypingEmitter((target, state) => live.sendTyping(target, state));
  const leave = followDraftTyping(subscribeDraft, readBody, emitter, room);
  const offTyping = live.typing.onChange((changed) => {
    if (changed === room) onChange();
  });
  const offPresence = live.presence.onChange(onChange);
  const offStatus = live.onStatus(onChange);
  const unwatch = peerId ? live.watchPresence([peerId]) : () => {};
  return () => {
    leave();
    offTyping();
    offPresence();
    offStatus();
    unwatch();
    lease.release();
    onConnection(null);
  };
}

export function useActivity({ company, room, draftScope, names, peerId }: ActivityOptions): Activity {
  const [connection, setConnection] = useState<RealtimeConnection | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const scope = useRef(draftScope);
  useLayoutEffect(() => {
    scope.current = draftScope;
  });
  useEffect(
    () => followActivity(company, room, peerId, () => readDraft(scope.current).body, setConnection, refresh),
    [company, room, peerId],
  );

  // Shown only while the socket is open: a closed or v1 connection cannot
  // update it, so it is hidden rather than shown stale.
  if (!connection || connection.status !== "open") return QUIET;
  const typists = connection.typing.typists(room).map((id) => names[id] || "Someone");
  const presence = peerId ? connection.presence.get(peerId) : undefined;
  return { typists, typing: typingLabel(typists), status: presenceLabel(presence), presence };
}
