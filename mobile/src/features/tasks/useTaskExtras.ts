// Two things that the task page asks for once: the chat messages that the task was made from (G-TASK-A02), and if
// this server offers help with AI (G-TASK-C33). Without an answer their rows are hidden.
import { useEffect, useState } from "react";
import {
  parseConversationSources,
  taskSourcesPath,
  type ConversationSource,
} from "../../../../shared/communication/workLinks";
import { client } from "../../client";
import type { TaskWorkspace } from "./types";

export function useTaskExtras(w: Pick<TaskWorkspace, "company" | "foreground">, taskId: string) {
  const { company, foreground } = w;
  const [sources, setSources] = useState<ConversationSource[]>([]);
  const [aiOffered, setAiOffered] = useState(false);
  useEffect(() => {
    if (!foreground) return;
    let live = true;
    const generation = client.generation;
    const current = () => live && generation === client.generation;
    client
      .request<unknown>(`/companies/${company}${taskSourcesPath(taskId)}`)
      .then((value) => {
        if (current())
          setSources(parseConversationSources(value).filter((one) => one.state === "available" && !!one.conversationId));
      })
      .catch(() => {
        if (live) setSources([]);
      });
    client
      .request<{ operations?: Record<string, boolean> }>(`/companies/${company}/intelligence/capabilities`)
      .then((value) => {
        if (current()) setAiOffered(value?.operations?.summary === true);
      })
      .catch(() => {
        if (live) setAiOffered(false);
      });
    return () => {
      live = false;
    };
  }, [company, foreground, taskId]);
  return { sources, aiOffered };
}
