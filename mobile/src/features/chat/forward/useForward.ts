// M7-T10.4 and .5: sends chosen messages to other chats (G-CHAT-A08, B06, B07).
//
// One message goes to one chat with each request, in the order of the chat. Every pair has its own number, which
// stays for all tries, and a pair that the server has confirmed is never sent again.
import { randomUUID } from "expo-crypto";
import { useRef, useState } from "react";
import {
  EXTERNAL_FORWARD_CODE,
  forwardPath,
  forwardPreviewPath,
  type ForwardPreview,
} from "../../../../../shared/communication/scheduling";
import { client } from "../../../client";
import type { Message } from "../../shell/workspaceTypes";
import { writtenWords } from "../select/messageWords";

export type ForwardChat = { id: string; name: string; outside: boolean }; // outside: people outside the company read it
export type ForwardRefusal = NonNullable<ForwardPreview["reason"]> | "other";

/** What the server said about one chat before anything is sent. */
type Check = { refusal: ForwardRefusal | null; outside: boolean; leftOut: Record<string, number> }; // files, by message

export type ForwardResult =
  | { kind: "sent"; chats: ForwardChat[]; leftOut: number }
  | { kind: "tick" } // people outside the company would read it, and the tick is missing
  | { kind: "filesOnly" } // only files that this server cannot forward
  | { kind: "refused"; chat: ForwardChat; refusal: ForwardRefusal }
  | { kind: "failed"; chats: ForwardChat[]; error: Error };

export type ForwardOptions = {
  company: string;
  conversation: string; // where the messages are now
  messages: readonly Message[]; // oldest first
};

const files = (m: Message) => m.mediaIds?.length ?? 0;
const statusOf = (error: unknown) => (error as { status?: number }).status;

export function useForward({ company, conversation, messages }: ForwardOptions) {
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [sending, setSending] = useState(false);
  const running = useRef(false);
  const known = useRef(new Map<string, Check>());
  const attempts = useRef(new Map<string, { key: string; includeFiles: boolean }>());
  const confirmed = useRef(new Set<string>());

  function keep(chat: string, check: Check) {
    known.current.set(chat, check);
    setChecks((now) => ({ ...now, [chat]: check }));
  }

  /** Asks the server about one chat. The rules are the same for all messages; only the files differ. */
  async function check(chat: ForwardChat): Promise<Check> {
    const old = known.current.get(chat.id);
    if (old) return old;
    const result: Check = { refusal: null, outside: chat.outside, leftOut: {} };
    for (const [index, message] of messages.entries()) {
      if (index > 0 && !files(message)) continue;
      const preview = await client.request<ForwardPreview>(
        `/companies/${company}${forwardPreviewPath(chat.id, conversation, message.id)}&includeFiles=true`,
      );
      if (!preview.allowed) {
        // Not kept: the owner can allow it, and then the next try works
        return { ...result, refusal: preview.reason ?? "other" };
      }
      result.outside ||= !!preview.destinationExternal;
      result.leftOut[message.id] = Math.min(preview.omittedAttachments, files(message));
    }
    keep(chat.id, result);
    return result;
  }

  async function post(message: Message, chat: ForwardChat, { outside, leftOut }: Check) {
    const pair = `${message.id} ${chat.id}`;
    if (confirmed.current.has(pair)) return;
    const attempt = attempts.current.get(pair) ?? {
      key: randomUUID(),
      // An older server says that every file stays behind, and does not know this word
      includeFiles: files(message) > (leftOut[message.id] ?? 0),
    };
    attempts.current.set(pair, attempt);
    await client.request(`/companies/${company}${forwardPath(chat.id)}`, "POST", {
      clientMessageId: attempt.key,
      sourceConversationId: conversation,
      sourceMessageId: message.id,
      ...(attempt.includeFiles ? { includeFiles: true } : {}),
      ...(outside ? { confirmExternal: true } : {}),
    });
    confirmed.current.add(pair);
  }

  async function run(chats: readonly ForwardChat[], agreed: boolean): Promise<ForwardResult> {
    const plan: { chat: ForwardChat; found: Check }[] = [];
    for (const chat of chats) {
      try {
        const found = await check(chat);
        if (found.refusal) return { kind: "refused", chat, refusal: found.refusal };
        plan.push({ chat, found });
      } catch (error) {
        return { kind: "failed", chats: [chat], error: error as Error };
      }
    }
    if (!agreed && plan.some(({ found }) => found.outside)) return { kind: "tick" };

    // A file alone that stays behind would arrive as an empty message
    const goes = (message: Message, { leftOut }: Check) =>
      !!writtenWords(message) || !files(message) || files(message) > (leftOut[message.id] ?? 0);
    const reached = plan.filter(({ found }) => messages.some((message) => goes(message, found)));
    if (!reached.length) return { kind: "filesOnly" };

    const failed: ForwardChat[] = [];
    let reason: Error | null = null;
    for (const { chat, found } of reached) {
      try {
        for (const message of messages) if (goes(message, found)) await post(message, chat, found);
      } catch (error) {
        if ((error as { code?: string }).code === EXTERNAL_FORWARD_CODE) {
          // The chat was shared with outside people a moment ago
          keep(chat.id, { ...found, outside: true });
          return { kind: "tick" };
        }
        // Later messages of this chat wait, so that the order stays
        failed.push(chat);
        reason ??= error as Error;
        if (statusOf(error) === 0) {
          const place = reached.findIndex((one) => one.chat.id === chat.id);
          failed.push(...reached.slice(place + 1).map((one) => one.chat));
          break;
        }
      }
    }
    if (reason) return { kind: "failed", chats: failed, error: reason };
    // The same file that stays behind in two chats is one file
    const leftOut = messages.reduce(
      (sum, { id }) => sum + Math.max(0, ...plan.map(({ found }) => found.leftOut[id] ?? 0)),
      0,
    );
    return { kind: "sent", chats: reached.map(({ chat }) => chat), leftOut };
  }

  return {
    sending,
    check,
    /** Outside people can read this chat, from the list or from the answer of the server. */
    isOutside: (chat: ForwardChat) => chat.outside || !!checks[chat.id]?.outside,
    /** How many files stay behind when it goes to these chats, as far as the server has answered. */
    leftOut: (chats: readonly ForwardChat[]) =>
      messages.reduce((sum, { id }) => sum + Math.max(0, ...chats.map((chat) => checks[chat.id]?.leftOut[id] ?? 0)), 0),
    /** Null: the last one is still on its way. */
    async send(chats: readonly ForwardChat[], agreed: boolean): Promise<ForwardResult | null> {
      if (running.current) return null;
      running.current = true;
      setSending(true);
      try {
        return await run(chats, agreed);
      } finally {
        running.current = false;
        setSending(false);
      }
    },
  };
}
