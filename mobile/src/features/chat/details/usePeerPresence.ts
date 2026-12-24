// M7-T13.3: the status of the other person of a direct chat, for the details page.
import { useEffect, useReducer, useState } from "react";
import type { PresenceEntry } from "../../../../../shared/communication/presence";
import type { RealtimeConnection } from "../../../../../shared/communication/realtime";
import { acquireRealtime } from "../../../realtime";

/** Watches one person on the shared connection until the returned function is called. */
function follow(
  company: string,
  peerId: string | undefined,
  onConnection: (connection: RealtimeConnection | null) => void,
  onChange: () => void,
): (() => void) | undefined {
  if (!peerId) return undefined;
  const lease = acquireRealtime(company);
  if (!lease) return undefined;
  const live = lease.connection;
  onConnection(live);
  const offPresence = live.presence.onChange(onChange);
  const offStatus = live.onStatus(onChange);
  const unwatch = live.watchPresence([peerId]);
  return () => {
    offPresence();
    offStatus();
    unwatch();
    lease.release();
    onConnection(null);
  };
}

/** Undefined while it is not known: a closed connection cannot say who is there now. */
export function usePeerPresence(company: string, peerId: string | undefined): PresenceEntry | undefined {
  const [connection, setConnection] = useState<RealtimeConnection | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => follow(company, peerId, setConnection, refresh), [company, peerId]);
  return peerId && connection?.status === "open" ? connection.presence.get(peerId) : undefined;
}
