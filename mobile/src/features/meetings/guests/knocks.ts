// M9-T14.1: the people who wait, as the card needs them.
import type { LobbyEntry } from "../../../../../shared/communication/meetingLobby";
import { firstName } from "../../calls/parts/callTime";

export interface Knock {
  /** One request. The same person asking again is a new one. */
  key: string;
  entry: LobbyEntry;
  name: string;
  /** For the messages: "Kiran". */
  short: string;
  /** "Guest from Podium Works", "Guest, asking again", "From your company" */
  second: string;
}

/** The server changes the version whenever a person asks, is answered or waits again. */
export const knockKey = ({ id, version }: Pick<LobbyEntry, "id" | "version">) => `${id}:${version}`;

function secondLine(entry: LobbyEntry): string {
  if (!entry.guest) return "From your company";
  const from = entry.company ? `Guest from ${entry.company}` : "Guest from outside your company";
  if ((entry.requests ?? 1) < 2) return from;
  return entry.company ? `${from}, asking again` : "Guest, asking again";
}

const askedAt = ({ requestedAt }: LobbyEntry) => (requestedAt && Date.parse(requestedAt)) || Number.MAX_SAFE_INTEGER;

/** Who waits, the one who asked first at the top. `answered` holds the keys that have an answer already. */
export function knocksOf(waiting: readonly LobbyEntry[], answered: readonly string[], nameOf: (userId: string) => string): Knock[] {
  return waiting
    .map((entry): Knock => {
      const known = entry.displayName || (entry.userId && nameOf(entry.userId)) || "";
      const unknown = entry.guest ? "A guest" : "A colleague";
      return {
        key: knockKey(entry),
        entry,
        name: known || unknown,
        short: known ? firstName(known) : unknown,
        second: secondLine(entry),
      };
    })
    .filter(({ key }) => !answered.includes(key))
    .sort((a, b) => askedAt(a.entry) - askedAt(b.entry));
}

/** What the host reads after a no. A guest may ask two times, a colleague after half a minute. */
export function refusedDetail({ short, entry: { guest, requests } }: Knock): string | undefined {
  if (!guest) return `${short} can ask again in 30 seconds.`;
  if (requests === undefined) return undefined; // an older server does not say it
  return requests < 2 ? `${short} can ask one more time.` : `${short} cannot ask again with this link.`;
}
