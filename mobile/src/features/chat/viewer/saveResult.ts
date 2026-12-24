// M7-T09.3: the result of "Save". While the person chooses a folder, Android puts the app in the background and the
// chat is closed and opened again. The result waits here for the page that is there afterwards.
import { useEffect } from "react";
import { useMessage } from "../../../ui/Message";
import type { AppMessage } from "../../shell/messages";

let waiting: { chat: string; message: AppMessage } | null = null;
const listeners = new Set<() => void>();

export const chatKey = (company: string, conversation: string) => `${company}:${conversation}`;

export function tellResult(chat: string, message: AppMessage) {
  waiting = { chat, message };
  for (const listener of [...listeners]) listener();
}

/** Shows the result once, in the chat that it belongs to. */
export function useSaveResult(chat: string) {
  const say = useMessage();
  useEffect(() => {
    const show = () => {
      if (waiting?.chat !== chat) return;
      const { message } = waiting;
      waiting = null;
      say(message);
    };
    show();
    listeners.add(show);
    return () => {
      listeners.delete(show);
    };
  }, [chat, say]);
}
