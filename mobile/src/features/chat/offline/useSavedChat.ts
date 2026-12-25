// D-SHELL-01: an opened chat stays readable without internet, also after a restart: the newest messages, for 7 days,
// without photos and files. The store decides what may be kept (features/shell/savedData.ts).
import { useEffect, useRef, useState } from "react";
import { chatMediaBody } from "../../../../../shared/communication/media";
import { savedData, type SavedCopy } from "../../shell/savedData";
import type { Conversation, Message } from "../../shell/workspaceTypes";
import { documentName } from "../select/messageWords";

// A busy chat must not write to the phone for every message
const KEEP_EVERY_MS = 3000;

type Room = { company: string; conversation: string; userId: string };

/** Keeps what the server has just sent. Without `conversation` the access is not sure, so nothing is written. */
export function useKeepChat(
  { company, conversation: id, userId }: Room,
  { conversation, messages, hasMore }: { conversation: Conversation | null; messages: Message[]; hasMore: boolean },
) {
  const keptAt = useRef(0);
  useEffect(() => {
    if (!conversation || conversation.id !== id || !messages.length) return;
    const timer = setTimeout(
      () => {
        if (!savedData.isFor(company, userId)) return;
        keptAt.current = Date.now();
        const rows = messages.map((one) => ({
          ...one,
          body: documentName(one) ? "" : chatMediaBody(one.body, one), // a photo can carry its file name as text
          senderName: one.external?.name,
        }));
        void savedData.save("chat", { rows }, id, hasMore);
      },
      Math.max(0, keptAt.current + KEEP_EVERY_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [company, id, userId, conversation, messages, hasMore]);
}

/** The kept messages. undefined: still looking. null: nothing is kept. */
export function useSavedChat({ company, conversation: id, userId }: Room, on: boolean) {
  const key = [company, id, userId].join(":");
  const [found, setFound] = useState<{ key: string; copy: SavedCopy<"chat"> | null }>();
  useEffect(() => {
    if (!on) return;
    let live = true;
    const copy = savedData.isFor(company, userId) ? savedData.read("chat", id) : Promise.resolve(null);
    void copy.then((read) => {
      if (live) setFound({ key, copy: read });
    });
    return () => {
      live = false;
    };
  }, [on, key, company, id, userId]);
  return on && found?.key === key ? found.copy : undefined;
}
