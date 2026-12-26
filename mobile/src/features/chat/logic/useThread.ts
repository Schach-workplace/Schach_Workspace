// M7-T01.6: one open thread: its first message, the replies, older replies, what was read of it, and why it
// closed by itself.
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { mergeMessages } from "../../../../../shared/communication/history";
import {
  olderRepliesRevoked,
  threadFromPage,
  threadPath,
  withOlderReplies,
  type ThreadPage,
  type ThreadView,
} from "../../../../../shared/communication/pagination";
import {
  messageAnchorPath,
  parseMessageAnchor,
  parseThreadSummary,
  threadActionPath,
  threadClosedKind,
  threadReadTarget,
  type ThreadClosedKind,
  type ThreadSummary,
} from "../../../../../shared/communication/threads";
import { client } from "../../../client";
import type { Message } from "../../shell/workspaceTypes";
import type { SourceGuard } from "./useSourceGuard";

export type ThreadAnswer = ThreadPage<Message> & { thread?: unknown };
/** How often the open thread is read again (like the web app). */
const REFRESH_MS = 15_000;
const isGone = (e: unknown) => (e as { status?: number } | null)?.status === 404;

export interface ThreadOptions {
  guard: SourceGuard;
  foreground: boolean;
  /** Really on the screen: only then the thread counts as read. */
  onScreen?: boolean;
  /** One thread or message could not be read. */
  onFailed: (e: Error) => void;
}

export function useThread({ guard, foreground, onScreen = foreground, onFailed }: ThreadOptions) {
  const { root, engineRef } = guard;
  const [thread, setThread] = useState<ThreadView<Message> | null>(null);
  const [olderBusy, setOlderBusy] = useState(false);
  // T022: the open thread's follow/unread/forum summary.
  const [summary, setSummary] = useState<ThreadSummary | null>(null);
  // Why the open thread closed: its root was removed, or the reader lost it.
  const [closed, setClosed] = useState<ThreadClosedKind | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const readSentRef = useRef(0);
  const [shownRoot, setShownRoot] = useState(root);
  if (shownRoot !== root) {
    setShownRoot(root);
    setClosed(null);
    setListOpen(false);
    setSummary(null);
  }
  useEffect(() => {
    readSentRef.current = 0;
  }, [root]);

  const read = (rootId: string, cursor?: string) =>
    client.requestThread<ThreadAnswer>(root + threadPath(rootId, cursor));

  /** Shows a scoped thread read, or the closed notice for a removed root. */
  function adopt(result: ThreadAnswer, keep = false) {
    if (result.root.removed) {
      setThread((t) => (t?.root.id === result.root.id ? null : t));
      setClosed("removed");
      return;
    }
    setClosed(null);
    setThread((t) =>
      keep ? (t?.root.id === result.root.id ? threadFromPage(result, t) : t) : threadFromPage(result),
    );
    const next = parseThreadSummary(result.thread);
    setSummary((now) => (now && now.rootId !== result.root.id && keep ? now : next));
  }

  /**
   * A thread read answered 404: the root's anchor tells a removed first
   * message (still visible as removed) from a thread the reader lost.
   */
  function closeLost(rootId: string) {
    const valid = guard.sameOpening();
    void client
      .request<unknown>(root + messageAnchorPath(rootId))
      .then(parseMessageAnchor, () => null)
      .then((anchor) => {
        if (valid()) setClosed(threadClosedKind(anchor));
      });
  }
  function checkClosed(rootId: string) {
    const valid = guard.sameOpening();
    void read(rootId)
      .then((v) => {
        if (valid() && v.root.removed) setClosed("removed");
      })
      .catch((e) => {
        if (valid() && isGone(e)) closeLost(rootId);
      });
  }

  /** Opens the thread of a message, also when the message itself is a reply. */
  async function open(message: Message) {
    const valid = guard.beginSource(message.id, message.replyToId);
    const rootId = message.replyToId || message.id;
    try {
      const result = await read(rootId);
      if (valid(result)) adopt(result);
    } catch (e) {
      if (!valid()) return;
      // The root is gone (removed or outside the window): a closed notice,
      // never the replies that were on screen.
      if (isGone(e)) closeLost(rootId);
      else onFailed(e as Error);
    }
  }
  function close() {
    guard.cancelSource();
    setThread(null);
  }

  // T022: keep the open thread's replies and summary current (15 s, like web).
  const refresh = useEffectEvent(() => {
    if (!thread || !foreground) return;
    const rootId = thread.root.id;
    void read(rootId)
      .then((result) => {
        if (guard.isCurrent()) adopt(result, true);
      })
      .catch((e) => {
        if (!guard.isCurrent()) return;
        setThread((t) => (t?.root.id === rootId ? null : t));
        if (isGone(e)) closeLost(rootId);
      });
  });
  const openId = thread?.root.id;
  useEffect(() => {
    if (!openId) return;
    const timer = setInterval(() => refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [openId]);

  // T022.02: viewing replies advances the thread read position (only for
  // replies actually loaded); other devices hear of it through read sync.
  const reportRead = useEffectEvent(() => {
    if (!thread || !summary || summary.rootId !== thread.root.id || !onScreen) return;
    const target = threadReadTarget(summary, thread.messages, readSentRef.current);
    if (!target) return;
    readSentRef.current = target;
    const rootId = thread.root.id;
    void client
      .request<{ thread?: unknown }>(root + threadActionPath(rootId, "read"), "POST", { sequence: target })
      .then((v) => {
        const next = parseThreadSummary(v?.thread);
        if (guard.isCurrent() && next) setSummary((s) => (s?.rootId === rootId ? next : s));
      })
      .catch(() => {
        readSentRef.current = 0;
      });
  });
  useEffect(() => {
    reportRead();
  }, [thread?.messages, summary?.readSequence, summary?.rootId, onScreen]);

  async function loadOlder() {
    const view = thread;
    if (!view?.hasOlder || olderBusy) return;
    const same = (t: ThreadView<Message> | null) =>
      t?.root.id === view.root.id && t.olderCursor === view.olderCursor;
    const valid = guard.beginSource(view.root.id);
    setOlderBusy(true);
    try {
      const page = await read(view.root.id, view.olderCursor);
      if (valid(page)) setThread((t) => (t && same(t) ? withOlderReplies(t, page) : t));
    } catch (e) {
      if (!valid()) return;
      // A stale cursor or revoked room must not leave earlier rows on screen.
      if (olderRepliesRevoked(e)) setThread((t) => (same(t) ? null : t));
      onFailed(e as Error);
    } finally {
      if (guard.isCurrent()) setOlderBusy(false);
    }
  }

  /** `ids` and `untouched` come from resetSources of the guard. */
  function sourcesChanged(ids: string[], untouched: boolean) {
    if (!thread) return;
    const rootId = thread.root.id;
    if (untouched) {
      const additions = engineRef.current?.messages.filter((m) => m.replyToId === rootId) ?? [];
      if (additions.length) setThread({ ...thread, messages: mergeMessages(thread.messages, additions) });
    } else if (ids.includes(rootId)) {
      // T022: a changed root drops the thread at once and only says it is
      // closed when the scoped read confirms the root is gone.
      setThread(null);
      void Promise.resolve().then(() => checkClosed(rootId));
    } else if (thread.messages.some((m) => ids.includes(m.id))) setThread(null);
  }
  /** The chat is refused: nothing of it stays. */
  function drop() {
    setThread(null);
    setSummary(null);
    setClosed(null);
    setListOpen(false);
  }

  return {
    thread,
    /** Every message of the open thread, the first one included. */
    sources: thread ? [thread.root, ...thread.messages] : [],
    summary: summary && summary.rootId === thread?.root.id ? summary : null,
    /** The person followed, tagged or solved the thread. */
    summaryChanged: (next: ThreadSummary) => setSummary((s) => (!s || s.rootId === next.rootId ? next : s)),
    closed,
    dismissClosed: () => setClosed(null),
    listOpen,
    setListOpen,
    olderBusy,
    read,
    adopt,
    open,
    close,
    loadOlder,
    sourcesChanged,
    drop,
  };
}
