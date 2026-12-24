// M7-T20.5: the messages that can be exported, from the same history engine as the conversation page.
import { useEffect, useRef, useState } from "react";
import { ConversationHistory } from "../../../../../shared/communication/history";
import { client } from "../../../client";
import type { Message } from "../../shell/workspaceTypes";

type Loaded = { key: string; state: "ready" | "failed"; messages: Message[]; hasMore: boolean };

/** @param root the address of the chat; "" loads nothing */
export function useExportMessages(root: string) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [olderBusy, setOlderBusy] = useState(false);
  const engine = useRef<ConversationHistory<Message> | null>(null);
  const key = `${root}:${attempt}`;

  useEffect(() => {
    if (!root) return;
    let current = true;
    const history: ConversationHistory<Message> = new ConversationHistory<Message>(
      (path) => (path.endsWith("/thread") ? client.requestThread(root + path) : client.request(root + path)),
      () => {
        if (current) setLoaded({ key, state: "ready", messages: [...history.messages], hasMore: history.hasMore });
      },
      { resolveSources: true },
    );
    engine.current = history;
    history.bootstrap().then(
      () => {
        // An empty chat may tell no change
        if (current) setLoaded({ key, state: "ready", messages: [...history.messages], hasMore: history.hasMore });
      },
      () => {
        if (current) setLoaded({ key, state: "failed", messages: [], hasMore: false });
      },
    );
    return () => {
      current = false;
      history.dispose();
      engine.current = null;
    };
  }, [root, key]);

  const now = loaded?.key === key ? loaded : null;
  return {
    state: now?.state ?? ("loading" as const),
    /** Oldest first. */
    messages: now?.messages ?? [],
    hasMore: now?.hasMore ?? false,
    olderBusy,
    tryAgain: () => setAttempt((old) => old + 1),
    /** False: the older messages did not come. */
    older: async (): Promise<boolean> => {
      if (!engine.current || olderBusy) return true;
      setOlderBusy(true);
      const came = await engine.current.older().then(
        () => true,
        () => false,
      );
      setOlderBusy(false);
      return came;
    },
    /** Reads what changed since. */
    refresh: async () => {
      await engine.current?.sync().catch(() => undefined);
    },
  };
}
