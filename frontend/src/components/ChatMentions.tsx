import { Card } from '@/components/ui/card';
import { useEffect, useState, useId } from 'react';
import { AtSign } from 'lucide-react';
import { communicationRequest } from '../communication/api';
import { relativeTime } from './UI';

type ChatUpdate = {
  eventId: string;
  conversationId: string;
  messageId?: string;
  kind: string;
  createdAt: string;
  read: boolean;
};

export default function ChatMentions({ company }: { company: string }) {
  const heading = useId();
  const [mentions, setMentions] = useState<ChatUpdate[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const result = await communicationRequest<{ events: ChatUpdate[] }>(
          company,
          '/communication/inbox',
          { signal: controller.signal },
        );
        if (!controller.signal.aborted)
          setMentions(
            result.events.filter((event) => event.kind === 'message_mention' && event.messageId),
          );
      } catch {
        if (!controller.signal.aborted) setMentions([]);
      } finally {
        pending = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [company]);
  if (!mentions.length) return null;
  return (
    <Card as="section" className="panel notifications-list" aria-labelledby={heading}>
      <div className="section-header">
        <h2 id={heading}>Chat mentions</h2>
      </div>
      {mentions.map((event) => (
        <article className={`notification ${event.read ? 'read' : 'unread'}`} key={event.eventId}>
          <span className="notification-icon notification-orange">
            <AtSign size={19} aria-hidden="true" />
          </span>
          <div className="notification-content">
            <div className="notification-title">
              <strong>Mentioned you in chat</strong>
              {!event.read && <span className="unread-dot" aria-label="Unread" />}
            </div>
            <div className="notification-actions">
              <time dateTime={event.createdAt}>{relativeTime(event.createdAt)}</time>
            </div>
          </div>
          <a
            className="notification-open"
            aria-label="Open chat mention"
            href={
              '#connect?' +
              new URLSearchParams({ conversation: event.conversationId, message: event.messageId! })
            }
            onClick={() => {
              if (!event.read)
                void communicationRequest(
                  company,
                  `/communication/inbox/${encodeURIComponent(event.eventId)}/ack`,
                  { method: 'POST', body: {} },
                ).catch(() => {});
            }}
          />
        </article>
      ))}
    </Card>
  );
}
