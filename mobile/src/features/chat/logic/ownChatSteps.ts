/**
 * Every change of a chat (its people, a role, a rule) raises its version by one. A chat with another version starts
 * again, because the change can have taken something away. When this person made the change on the details page, that
 * page would close and the answer "Role changed" would be lost.
 *
 * The server takes a change only for the version that it was sent for. So when it took one of this person for
 * version 4, the step from 4 to 5 is that change and nothing else.
 */
const steps = new Map<string, Map<number, Promise<boolean>>>();

/** @param chat the address of the chat and the person @param from the version that the change was sent for */
export function watchChatStep<T>(chat: string, from: number, sent: Promise<T>): Promise<T> {
  const own = steps.get(chat) ?? new Map<number, Promise<boolean>>();
  steps.set(chat, own);
  own.set(
    from,
    sent.then(
      () => true,
      () => false,
    ),
  );
  return sent;
}

/** True when this person made every step between the two versions. The news can come before the answer: it waits. */
export async function areOwnChatSteps(chat: string, from: number, to: number): Promise<boolean> {
  const own = steps.get(chat);
  if (!own || to <= from) return false;
  for (let version = from; version < to; version++) if (!(await own.get(version))) return false;
  for (const version of [...own.keys()]) if (version < to) own.delete(version);
  return true;
}
