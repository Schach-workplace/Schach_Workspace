// M7-T16: the words of a thread, the same in the list and on its page.
import { THREAD_UNREAD_CAP } from "../../../../../shared/communication/threads";
import type { Message } from "../../shell/workspaceTypes";
import { clockWords, dayWords } from "../logic/chatTime";

/** A forum channel has topics, every other chat has threads. */
export const threadNoun = (forum: boolean) => (forum ? "topic" : "thread");

export const answersWords = (count: number) => (count === 0 ? "No answers yet" : `${count} ${count === 1 ? "answer" : "answers"}`);

export const newAnswersWords = (count: number) =>
  count < 1 ? "" : `${count >= THREAD_UNREAD_CAP ? `${THREAD_UNREAD_CAP}+` : count} new ${count === 1 ? "answer" : "answers"}`;

/** "4:02 pm" for today, "Yesterday, 4:02 pm" and "Monday, 21 December, 4:02 pm" for other days. */
export function momentWords(at: string, now: Date): string {
  const clock = clockWords(at);
  if (!clock) return "";
  const day = dayWords(at, now);
  return day === "Today" ? clock : `${day}, ${clock}`;
}

/**
 * How many answers each first message has, from the loaded messages. The list always reaches from its oldest
 * message to the newest one, so for a first message that is loaded every answer is loaded too.
 */
export function replyCounts(messages: readonly Pick<Message, "replyToId" | "removed">[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { replyToId, removed } of messages)
    if (replyToId && !removed) counts.set(replyToId, (counts.get(replyToId) ?? 0) + 1);
  return counts;
}
