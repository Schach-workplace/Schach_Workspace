// What an error of the server means for a task, and the words for it. Status 0 is what the client gives when no
// answer came.
import type { AppMessage } from "../shell/messages";

const partsOf = (error: unknown) => (error ?? {}) as { status?: unknown; code?: unknown };

export const statusOf = (error: unknown): number | null => {
  const { status } = partsOf(error);
  return typeof status === "number" ? status : null;
};

/** No answer, or a server that broke down: the change may be saved all the same. */
export const answerLost = (error: unknown): boolean => {
  const status = statusOf(error);
  return status !== null && (status === 0 || status >= 500);
};

/** Somebody else was faster. */
export const isConflict = (error: unknown): boolean =>
  statusOf(error) === 409 && partsOf(error).code === "version_conflict";

/** The task is gone for this person: nothing of it may stay on the screen. */
export const accessLost = (error: unknown): boolean => [401, 403, 404].includes(statusOf(error) ?? -1);

export const sentenceOf = (error: unknown): string =>
  error instanceof Error && error.message.trim() ? error.message.trim() : "Try again in a moment.";

export const CHECK_CONNECTION = "Check your connection.";

export const changedMessage: AppMessage = {
  kind: "info",
  title: "Someone changed this task",
  detail: "Look at it again.",
};

/** Try again after the page was closed: the task opens, and the person decides on what is there now. */
export const lookFirstMessage: AppMessage = {
  kind: "info",
  title: "Not sent again yet",
  detail: "Look at the task, then try again.",
};

/** A red card that stays until the person acts. */
export function failedMessage(error: unknown, title: string, tryAgain?: () => void): AppMessage {
  return {
    kind: "failed",
    title,
    detail: answerLost(error) ? CHECK_CONNECTION : sentenceOf(error),
    ...(tryAgain ? { action: { label: "Try again", onPress: tryAgain } } : {}),
  };
}
