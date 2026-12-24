// M7-T10.3: an old message is changed in the message box (G-CHAT-A07, C07).
import { useState } from "react";
import { useMessage } from "../../../ui/Message";
import { splitSentence } from "../../shell/messages";
import type { Message } from "../../shell/workspaceTypes";
import type { MessageBoxEdit } from "../composer/MessageBox";
import { useMessageActions } from "../logic/useMessageActions";

export type EditMessageOptions = {
  company: string;
  conversationId: string;
  format?: string;
  names: Record<string, string>;
  newest: (id: string) => Message | undefined; // the loaded message as it is now, also right after onRefresh
  onRefresh: () => Promise<void>;
};

export function useEditMessage({ newest, onRefresh, ...chat }: EditMessageOptions) {
  const say = useMessage();
  const [message, setMessage] = useState<Message | null>(null);
  const stop = () => setMessage(null);
  const { text, setText, selection, onSelectionChange, applyFormat, insertEmoji, saveEdit } = useMessageActions({
    ...chat,
    message,
    onRefresh,
    onDone: stop,
    onError: (words) => void failed(words),
  });
  function start(next: Message) {
    setMessage(next);
    setText(next.body);
    onSelectionChange({ start: next.body.length, end: next.body.length });
  }
  /** Somebody or another phone changed the message meanwhile: the person looks at the new text first. */
  async function failed(words: string) {
    if (!message) return;
    await onRefresh().catch(() => undefined);
    const now = newest(message.id);
    if (now?.removed) {
      stop();
      say({ kind: "info", title: "This message was removed" });
    } else if (now && now.revision !== message.revision) {
      start(now);
      say({ kind: "info", title: "This message was changed", detail: "Check it again." });
    } else say({ kind: "failed", ...splitSentence(words) });
  }

  const box: MessageBoxEdit | null = message && {
    text, setText, selection, onSelectionChange, applyFormat, insertEmoji, saveEdit, onCancel: stop,
  };
  return { box, start, stop };
}
