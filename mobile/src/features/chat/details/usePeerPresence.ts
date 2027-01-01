// M7-T13.3: who is there and who was last here when, for the pages with people.
import { useEffect, useReducer, useState } from "react";
import type { PresenceEntry } from "../../../../../shared/communication/presence";
import type { RealtimeConnection } from "../../../../../shared/communication/realtime";
import { acquireRealtime } from "../../../realtime";

/** Watches these people on the shared connection until the returned function is called. */
function follow(
  company: string,
  people: string[],
  onConnection: (connection: RealtimeConnection | null) => void,
  onChange: () => void,
): (() => void) | undefined {
  if (!people.length) return undefined;
  const lease = acquireRealtime(company);
  if (!lease) return undefined;
  const live = lease.connection;
  onConnection(live);
  const offPresence = live.presence.onChange(onChange);
  const offStatus = live.onStatus(onChange);
  const unwatch = live.watchPresence(people);
  return () => {
    offPresence();
    offStatus();
    unwatch();
    lease.release();
    onConnection(null);
  };
}

/** Undefined while it is not known: a closed connection cannot say who is there now. */
export function usePresenceOf(company: string, people: readonly string[]): (id: string) => PresenceEntry | undefined {
  const [connection, setConnection] = useState<RealtimeConnection | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const key = people.join(" ");
  useEffect(() => follow(company, key ? key.split(" ") : [], setConnection, refresh), [company, key]);
  return (id) => (connection?.status === "open" ? connection.presence.get(id) : undefined);
}

export function usePeerPresence(company: string, peerId: string | undefined): PresenceEntry | undefined {
  const of = usePresenceOf(company, peerId ? [peerId] : []);
  return peerId ? of(peerId) : undefined;
}
