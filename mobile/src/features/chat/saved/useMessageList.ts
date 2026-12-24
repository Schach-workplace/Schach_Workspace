// M7-T18.1: the saved messages of this person, or the pinned messages of one chat, and what can be done with them.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { client } from "../../../client";
import type { Message } from "../../shell/workspaceTypes";

export const savedPath = (company: string) => `/companies/${company}/communication/saved`;
export const pinsPath = (company: string, conversation: string) =>
  `/companies/${company}/conversations/${conversation}/pins`;

type Target = Pick<Message, "id" | "conversationId">;
const messagePath = (company: string, message: Target) =>
  `/companies/${company}/conversations/${message.conversationId}/messages/${message.id}`;

/** Only this person sees it. Without a time the message has no reminder, also when it had one before. */
export const saveMessage = (company: string, message: Target, remindAt = "") =>
  client.request<unknown>(messagePath(company, message) + "/save", "POST", {
    saved: true,
    ...(remindAt ? { remindAt } : {}),
  });
export const unsaveMessage = (company: string, message: Target) =>
  client.request<unknown>(messagePath(company, message) + "/save", "POST", { saved: false });
/** Everybody in the chat sees a pinned message. */
export const pinMessage = (company: string, message: Target & Pick<Message, "revision">, pinned: boolean) =>
  client.request<unknown>(messagePath(company, message) + "/pin", "POST", { pinned, expectedRevision: message.revision });

const REFRESH_MS = 15_000;

/** One list of messages. An empty path reads nothing. Every 15 seconds it is read again, like the web app. */
export function useMessageList(path: string, foreground: boolean) {
  const [state, setState] = useState<{ path: string; messages: Message[]; reminders: Record<string, string> } | null>(null);
  const [error, setError] = useState("");
  const sequence = useRef(0);

  async function reload() {
    if (!path) return;
    const request = ++sequence.current;
    const generation = client.generation;
    const current = () => request === sequence.current && generation === client.generation;
    try {
      const answer = await client.request<{ messages?: Message[]; reminders?: Record<string, string> }>(path);
      if (!current()) return;
      setState({ path, messages: answer.messages ?? [], reminders: answer.reminders ?? {} });
      setError("");
    } catch (e) {
      if (!current()) return;
      // Nothing stays on the screen that this person may not see any more
      setState(null);
      setError((e as Error).message);
    }
  }

  const read = useEffectEvent(() => {
    if (foreground) void reload();
  });
  useEffect(() => {
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) read();
    });
    const timer = setInterval(() => read(), REFRESH_MS);
    return () => {
      waits = false;
      sequence.current++;
      clearInterval(timer);
    };
  }, [path]);

  const list = state?.path === path ? state : null;
  return { messages: list?.messages ?? [], reminders: list?.reminders ?? {}, loaded: !!list, error, reload };
}
