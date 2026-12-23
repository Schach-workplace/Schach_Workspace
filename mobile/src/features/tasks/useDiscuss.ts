// G-TASK-B06: "Discuss" opens the direct chat with the owner. For the owner it is the chat with the reviewer.
// There is no chat of a task itself.
import { router } from "expo-router";
import { useRef } from "react";
import { client } from "../../client";
import { icons } from "../../ui/icons";
import { useMessage } from "../../ui/Message";
import type { TopBarAction } from "../../ui/TopBar";
import { useWorkspace } from "../shell/WorkspaceProvider";
import type { WorkTask } from "../shell/workspaceTypes";
import { failedMessage } from "./taskErrors";

/** The icon for the top bar. Empty: a viewer, or there is nobody else to talk to. */
export function useDiscuss(task: Pick<WorkTask, "ownerId" | "reviewerId"> | null): TopBarAction[] {
  const w = useWorkspace();
  const say = useMessage();
  const pending = useRef(false);
  const me = w.work?.me;
  const otherId = task && me ? (task.ownerId === me.id ? task.reviewerId : task.ownerId) : "";
  const other = w.work?.people.find((person) => person.id === otherId && person.active && person.id !== me?.id);
  if (!other || !me || me.role === "viewer") return [];

  const { company } = w;
  const show = (id: string) => router.push({ pathname: "/chat/[id]", params: { id, company } });
  async function open(person: { id: string; name: string }) {
    if (pending.current) return;
    const known = w.conversations.find(({ kind, peerId }) => kind === "dm" && peerId === person.id);
    if (known) {
      show(known.id);
      return;
    }
    pending.current = true;
    const generation = client.generation;
    try {
      // The server gives the chat that exists when these two people already have one
      const chat = await client.request<{ id: string }>(`/companies/${company}/conversations`, "POST", {
        kind: "dm",
        public: false,
        participantIds: [person.id],
      });
      if (generation !== client.generation) return;
      await w.refresh();
      if (generation === client.generation) show(chat.id);
    } catch (error) {
      if (generation === client.generation) say(failedMessage(error, `Chat with ${person.name} not opened`));
    } finally {
      pending.current = false;
    }
  }
  return [{ icon: icons.message, label: "Discuss", testID: "task-discuss", onPress: () => void open(other) }];
}
