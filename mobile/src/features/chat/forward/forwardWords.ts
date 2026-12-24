// What a person reads when messages are forwarded, or why they are not (G-CHAT-A08, B06, D05).
import { splitSentence, type AppMessage } from "../../shell/messages";
import type { Message } from "../../shell/workspaceTypes";
import type { ForwardRefusal } from "./useForward";

const NOT_ALLOWED: AppMessage = {
  kind: "refused",
  title: "This cannot be forwarded",
  detail: "The owner of this chat does not allow forwarding.",
};

/** Null: the page to choose the chats can open. */
export function whyNoForward({
  messages, offered, forwardable,
}: {
  messages: readonly Message[];
  offered: boolean; // the server can forward at all
  forwardable: boolean; // the rules of this chat, from conversationRights
}): AppMessage | null {
  if (!offered) return { kind: "info", title: "Forwarding does not work right now", detail: "Try again in a moment." };
  if (!forwardable) return NOT_ALLOWED;
  if (messages.some(({ format }) => format === "meeting-invitation"))
    return { kind: "info", title: "An invitation cannot be forwarded", detail: "Invite people in the meeting itself." };
  return null;
}

export function refusedForward(refusal: ForwardRefusal, chat: string): AppMessage {
  if (refusal === "forwarding_not_allowed") return NOT_ALLOWED;
  if (refusal === "cannot_post") return { kind: "refused", title: `You cannot write in ${chat}` };
  return { kind: "refused", title: `This cannot be forwarded to ${chat}` };
}

const chatsWords = (names: readonly string[]) => (names.length === 1 ? names[0] : `${names.length} chats`);
export const filesWords = (count: number, end: string) => `${count} ${count === 1 ? "file" : "files"} ${end}`;

export const forwarded = (names: readonly string[], leftOut: number): AppMessage => ({
  kind: "done",
  title: `Forwarded to ${chatsWords(names)}`,
  detail: leftOut ? filesWords(leftOut, leftOut === 1 ? "was not forwarded" : "were not forwarded") : undefined,
});

export const forwardFailed = (names: readonly string[], error: Error, again: () => void): AppMessage => ({
  kind: "failed",
  title: `Not forwarded to ${names.join(", ")}`,
  detail: (error as { status?: number }).status === 0 ? "Check your connection." : splitSentence(error.message).title,
  action: { label: "Try again", onPress: again },
});
