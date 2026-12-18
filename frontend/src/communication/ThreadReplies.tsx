import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';

function scrollParent(el: HTMLElement | null) {
  for (let node = el?.parentElement; node; node = node.parentElement) {
    if (
      /(auto|scroll)/.test(getComputedStyle(node).overflowY) &&
      node.scrollHeight > node.clientHeight
    )
      return node;
  }
  return null;
}

/**
 * Thread replies (oldest first) with "load older replies". The first visible
 * reply stays put while older ones are prepended above it. Rows rendered by
 * `children` must carry `data-thread-reply-id`. `loadOlder` reports its own errors.
 */
export default function ThreadReplies<M extends { id: string }>({
  messages,
  hasOlder,
  loadOlder,
  children,
}: {
  messages: M[];
  hasOlder: boolean;
  loadOlder: () => Promise<void>;
  children: (message: M) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a || !ref.current) return;
    const row = [...ref.current.querySelectorAll<HTMLElement>('[data-thread-reply-id]')].find(
      (r) => r.dataset.threadReplyId === a.id,
    );
    if (!row) return;
    anchor.current = null;
    const scroller = scrollParent(ref.current);
    if (scroller) scroller.scrollTop += row.getBoundingClientRect().top - a.top;
  }, [messages]);
  async function older() {
    const first = ref.current?.querySelector<HTMLElement>('[data-thread-reply-id]');
    anchor.current = first
      ? { id: first.dataset.threadReplyId!, top: first.getBoundingClientRect().top }
      : null;
    setBusy(true);
    try {
      await loadOlder();
    } catch {
      anchor.current = null;
    } finally {
      setBusy(false);
    }
  }
  return (
    <div ref={ref} className="connect-thread-replies">
      {hasOlder && (
        <Button className="connect-load" disabled={busy} onClick={() => void older()}>
          {busy ? 'Loading older replies…' : 'Load older replies'}
        </Button>
      )}
      {messages.map(children)}
    </div>
  );
}
