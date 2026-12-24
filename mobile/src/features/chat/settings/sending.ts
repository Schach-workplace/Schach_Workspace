// M7-T17, M7-T20: one change at a time, and the words for what the server answers.
import { useRef, useState } from "react";
import { notSentMessage } from "../../shell/keepForm";
import type { AppMessage } from "../../shell/messages";

const WORDS: Record<string, string> = {
  forbidden: "You do not have the right to do this.",
  version_conflict: "Somebody changed this at the same time. Look at it again, then try once more.",
  already_member: "This person is in the chat already.",
  invitation_unavailable: "This invitation was used, taken back or is too old.",
  space_exists: "This project or department has a space already.",
  external_channels_not_approved: "People from outside are not set up on your server yet. Ask an admin.",
  external_links_unconfigured: "Links are not set up on your server yet. Ask an admin.",
  external_limit: "This channel has the most people from outside already. End the access of one first.",
  guests_not_allowed: "Your company does not allow guests.",
};

const codeOf = (error: unknown) => String((error as { code?: unknown } | null)?.code ?? "");
/** Somebody else was faster: read the new state and ask again. */
export const isConflict = (error: unknown) => codeOf(error) === "version_conflict";
/** The simple sentence for a refusal, or undefined when the server has its own words. */
export const refusalWords = (error: unknown): string | undefined => WORDS[codeOf(error)];

/** The card for a change that did not work. */
export function failedMessage(error: unknown, title: string, tryAgain?: () => void): AppMessage {
  const detail = refusalWords(error);
  return detail ? { kind: "refused", title, detail } : notSentMessage(error, { title, tryAgain });
}

export type Sent<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** A second press while something is sent does nothing: it gives null. */
export function useSend() {
  const [busy, setBusy] = useState("");
  const active = useRef(false);
  async function send<T>(name: string, task: () => Promise<T>): Promise<Sent<T> | null> {
    if (active.current) return null;
    active.current = true;
    setBusy(name);
    const answer = await task().then(
      (value): Sent<T> => ({ ok: true, value }),
      (error: unknown): Sent<T> => ({ ok: false, error }),
    );
    active.current = false;
    setBusy("");
    return answer;
  }
  return { /** The name of what is being sent, or "". */ busy, send };
}
