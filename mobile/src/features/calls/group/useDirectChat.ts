// M8-T08.3: opens the chat with one person of the call. The call gets small and goes on.
import { router } from "expo-router";
import { useLayoutEffect, useRef } from "react";
import { client } from "../../../client";
import { useMessage } from "../../../ui/Message";
import { notSentMessage } from "../../shell/keepForm";
import { useWorkspace } from "../../shell/WorkspaceProvider";

export function useDirectChat(makeSmall: () => void) {
  const w = useWorkspace();
  const say = useMessage();
  const latest = useRef(w);
  const busy = useRef(false);
  useLayoutEffect(() => {
    latest.current = w;
  });

  return async function open(userId: string, name: string): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    const { company, conversations } = latest.current;
    const { generation } = client;
    const same = () => generation === client.generation && latest.current.company === company;
    try {
      let id = conversations.find(({ kind, peerId }) => kind === "dm" && peerId === userId)?.id;
      if (!id) {
        // The server gives the chat that exists when these two people already have one
        const made = await client.request<{ id: string }>(`/companies/${company}/conversations`, "POST", {
          kind: "dm",
          public: false,
          participantIds: [userId],
        });
        if (!same()) return;
        await latest.current.refresh();
        if (!same()) return;
        id = made.id;
      }
      makeSmall();
      latest.current.select(id);
      router.push({ pathname: "/chat/[id]", params: { id, company } });
    } catch (error) {
      if (same()) say(notSentMessage(error, { title: `Chat with ${name} not opened`, tryAgain: () => void open(userId, name) }));
    } finally {
      busy.current = false;
    }
  };
}
