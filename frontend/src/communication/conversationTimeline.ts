import type { CallTimelineEntry } from './Calls';
import type { Message } from './types';

type TimelineEntry =
  ({ type: 'call' } & CallTimelineEntry) | { type: 'message'; createdAt: string; message: Message };

export function conversationTimeline(
  messages: Message[],
  calls: CallTimelineEntry[],
  hasOlderMessages: boolean,
): TimelineEntry[] {
  // Keep the server's message sequence and leave older calls for the page
  // containing them. This keeps the same scroll anchors when loading history.
  const oldest = hasOlderMessages && messages[0] ? Date.parse(messages[0].createdAt) : -Infinity;
  const orderedCalls = calls
    .map((call) => ({ ...call, timestamp: Date.parse(call.createdAt) }))
    .filter((call) => call.timestamp >= oldest)
    .sort((a, b) => a.timestamp - b.timestamp);
  const entries: TimelineEntry[] = [];
  let nextCall = 0;
  for (const message of messages) {
    const timestamp = Date.parse(message.createdAt);
    while (nextCall < orderedCalls.length && orderedCalls[nextCall].timestamp < timestamp) {
      entries.push({ type: 'call', ...orderedCalls[nextCall++] });
    }
    entries.push({ type: 'message', createdAt: message.createdAt, message });
  }
  for (const call of orderedCalls.slice(nextCall)) entries.push({ type: 'call', ...call });
  return entries;
}
