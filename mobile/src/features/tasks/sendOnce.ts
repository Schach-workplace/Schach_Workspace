// Comments, time and files have no retry key on the server yet (BE-TASK-04). So after a lost answer the app looks
// at the task before it says anything, and before every second try. That is how nothing is saved twice.
import { answerLost } from "./taskErrors";

export type SendOnceResult =
  | { kind: "sent" }
  /** It is certain that nothing was saved: a second try is safe. */
  | { kind: "failed"; error: unknown }
  /** Nobody knows. The next try must look first. */
  | { kind: "unknown"; error: unknown };

export async function sendOnce({
  lookFirst = false,
  send,
  isThere,
}: {
  lookFirst?: boolean; // the try before ended with "unknown"
  send: () => Promise<unknown>;
  /** Reads the task again. Throws when no answer comes. */
  isThere: () => Promise<boolean>;
}): Promise<SendOnceResult> {
  if (lookFirst) {
    try {
      if (await isThere()) return { kind: "sent" };
    } catch (error) {
      return { kind: "unknown", error };
    }
  }
  try {
    await send();
    return { kind: "sent" };
  } catch (error) {
    if (!answerLost(error)) return { kind: "failed", error };
    try {
      return (await isThere()) ? { kind: "sent" } : { kind: "failed", error };
    } catch {
      return { kind: "unknown", error };
    }
  }
}
