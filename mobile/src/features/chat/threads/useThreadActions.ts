// M7-T16.3: follow, mark as resolved, open again and the tags of one thread. The old page uses it too.
// The server checks every right again.
import { useState } from "react";
import {
  parseThreadSummary,
  THREAD_CHANGED_TEXT,
  threadActionPath,
  toggleTopicTag,
  type ThreadSummary,
} from "../../../../../shared/communication/threads";
import type { ThreadCommand } from "./useThreadList";

export function useThreadActions(
  summary: ThreadSummary | null,
  command: ThreadCommand,
  onSummary: (summary: ThreadSummary) => void,
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rootId = summary?.rootId ?? "";

  /** True when the server did it. */
  async function act(path: string, method: string, body: unknown): Promise<boolean> {
    if (busy || !rootId) return false;
    setBusy(true);
    setError("");
    try {
      const result = await command<{ thread?: unknown }>(path, method, body);
      const next = parseThreadSummary(result?.thread);
      if (next) onSummary(next);
      return true;
    } catch (e) {
      setError((e as Error).message);
      // Somebody else changed the topic first: show how it is now, so that the next try starts from there
      if ((e as { status?: number }).status === 409) {
        try {
          const latest = await command<{ thread?: unknown }>(threadActionPath(rootId), "GET");
          const next = parseThreadSummary(latest?.thread);
          if (next) {
            onSummary(next);
            setError(THREAD_CHANGED_TEXT);
          }
        } catch {
          // The message of the conflict stays. The thread is read again after some seconds
        }
      }
      return false;
    } finally {
      setBusy(false);
    }
  }
  const change = (values: { resolved: boolean } | { tags: string[] }) =>
    act(threadActionPath(rootId), "PATCH", { expectedRevision: summary?.revision, ...values });

  return {
    busy,
    error,
    follow: (following: boolean) => act(threadActionPath(rootId, "follow"), "POST", { following }),
    toggleResolved: () => change({ resolved: !summary?.resolved }),
    toggleTag: (tag: string, offered: string[]) => change({ tags: toggleTopicTag(summary?.tags ?? [], tag, offered) }),
  };
}
