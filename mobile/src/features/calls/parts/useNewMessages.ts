// M8-T04.2: true when a message came into the chat of the call while the full call page is open. The page goes
// away when the person opens the chat, and with it the dot.
import { useEffect, useState } from "react";
import { acquireRealtime } from "../../../realtime";

export function useNewMessages(company: string, conversationId: string): boolean {
  const chat = `${company}|${conversationId}`;
  const [newIn, setNewIn] = useState("");
  useEffect(() => {
    if (!company || !conversationId) return;
    const lease = acquireRealtime(company);
    const stop = lease?.connection.onHint((hint) => {
      if (hint.eventKind === "message_created" && hint.conversationId === conversationId) setNewIn(chat);
    });
    return () => {
      stop?.();
      lease?.release();
    };
  }, [company, conversationId, chat]);
  return newIn === chat;
}
