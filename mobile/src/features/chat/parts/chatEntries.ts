import type { Message } from "../../shell/workspaceTypes";

// One row of GET conversations/{id}/calls
export interface ChatCall {
  id: string;
  kind: "audio" | "video";
  state: string;
  /** T028 canonical phase; absent on rows written before it. */
  phase?: string;
  createdBy: string;
  createdAt: string;
  /** Both together give the length. Absent when nobody was connected. */
  connectedAt?: string;
  endedAt?: string;
  answered?: boolean;
  declined?: boolean;
  /** T034: "huddle" or "voice_room" for a session that rang nobody. */
  mode?: string;
  meeting?: boolean;
  /** The words of the call were written down (live captions), so there can be a recap. */
  hasTranscript?: boolean;
  meetingId?: string;
  occurrenceId?: string;
}

export type ChatEntry<M extends { createdAt: string } = Message> = M | ChatCall;

export const isChatCall = <M extends { createdAt: string }>(item: ChatEntry<M>): item is ChatCall => "kind" in item;

// Puts the calls between the messages by time. Messages come oldest first, calls newest first, as the server
// sends them. While older messages are not loaded yet, calls from before the oldest one are left out.
export function chatEntries<M extends { createdAt: string }>(
  messages: readonly M[],
  calls: readonly ChatCall[],
  hasMore: boolean,
): ChatEntry<M>[] {
  const oldest = hasMore ? Date.parse(messages[0]?.createdAt ?? "") : -Infinity;
  const visible = calls.filter((call) => Date.parse(call.createdAt) >= oldest).reverse();
  const entries: ChatEntry<M>[] = [];
  let next = 0;
  for (const message of messages) {
    while (next < visible.length && Date.parse(visible[next].createdAt) <= Date.parse(message.createdAt)) {
      entries.push(visible[next++]);
    }
    entries.push(message);
  }
  return [...entries, ...visible.slice(next)];
}
