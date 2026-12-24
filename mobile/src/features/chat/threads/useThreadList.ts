// M7-T16.1: the threads of one chat (the topics of a forum), one page after the other. The old list uses it too.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  appendThreadPage,
  parseThreadList,
  threadListPath,
  type ThreadFilter,
  type ThreadListRow,
} from "../../../../../shared/communication/threads";
import type { Message } from "../../shell/workspaceTypes";

/** Runs a request relative to the conversation. */
export type ThreadCommand = <T>(path: string, method: string, body?: unknown) => Promise<T>;

export function useThreadList(command: ThreadCommand, filter: ThreadFilter) {
  const [rows, setRows] = useState<ThreadListRow<Message>[]>([]);
  const [cursor, setCursor] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [complete, setComplete] = useState(true);
  const [busy, setBusy] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);

  async function load(after = "") {
    const id = ++request.current;
    setBusy(true);
    setError("");
    try {
      const page = parseThreadList<Message>(await command(threadListPath(filter, after), "GET"));
      if (id !== request.current) return;
      setRows((now) => (after ? appendThreadPage(now, page) : page.threads));
      setCursor(page.cursor ?? "");
      setHasMore(!!page.hasMore);
      setComplete(page.complete !== false);
      setLoaded(true);
    } catch (e) {
      if (id !== request.current) return;
      // A failed first page shows nothing stale
      if (!after) {
        setRows([]);
        setHasMore(false);
      }
      setError((e as Error).message);
    } finally {
      if (id === request.current) setBusy(false);
    }
  }

  const loadFirst = useEffectEvent(() => load());
  const { following, tag, resolved } = filter;
  useEffect(() => {
    let waits = true;
    void Promise.resolve().then(() => {
      if (waits) void loadFirst();
    });
    return () => {
      waits = false;
      request.current++;
    };
  }, [following, tag, resolved]);

  return { rows, hasMore, complete, busy, loaded, error, more: () => load(cursor), retry: () => load() };
}
