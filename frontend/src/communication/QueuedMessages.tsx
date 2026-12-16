// Connect 2.0 T024: queued and failed sends above a composer, and the notices
// that explain removed sends. Nothing queued is ever dropped silently: a
// failed send stays until the user copies, edits, retries or discards it.
import { useCallback, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { noticeText, offlineStore } from '../../../shared/communication/offline';

const subscribe = (listener: () => void) => offlineStore.subscribe(listener);

export function useOfflineStatus() {
  return useSyncExternalStore(subscribe, () => offlineStore.offline);
}

export function QueuedMessages({ conversationId, threadRootId = '' }: { conversationId: string; threadRootId?: string }) {
  const read = useCallback(() => offlineStore.rows(conversationId, threadRootId), [conversationId, threadRootId]);
  const rows = useSyncExternalStore(subscribe, read);
  const [problem, setProblem] = useState('');
  if (!rows.length) return null;
  return (
    <section className="connect-queued" aria-label="Messages waiting to send">
      <ul>
        {rows.map((row) => (
          <li key={row.id} className={row.failed ? 'connect-queued-failed' : undefined}>
            <p className="connect-queued-text">{row.text}</p>
            <p className="connect-queued-status" role={row.failed ? 'alert' : 'status'}>
              {row.status}
            </p>
            <div className="connect-queued-actions">
              {row.failed && (
                <Button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(row.text).catch(() => setProblem('Copying is not available here.'));
                  }}
                >
                  Copy text
                </Button>
              )}
              {row.canEdit && (
                <Button
                  type="button"
                  onClick={() =>
                    setProblem(
                      offlineStore.restoreToDraft(row.id)
                        ? ''
                        : 'Send or clear the message you are writing, then choose Edit again.',
                    )
                  }
                >
                  Edit
                </Button>
              )}
              {row.canRetry && (
                <Button type="button" onClick={() => offlineStore.retry(row.id)}>
                  Retry
                </Button>
              )}
              {row.canCancel && (
                <Button type="button" onClick={() => offlineStore.cancel(row.id)}>
                  Cancel
                </Button>
              )}
              {row.canDiscard && (
                <Button type="button" onClick={() => offlineStore.discard(row.id)}>
                  Discard
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {problem && <p role="alert">{problem}</p>}
    </section>
  );
}

export function OfflineNotices() {
  const notices = useSyncExternalStore(subscribe, () => offlineStore.notices());
  if (!notices.length) return null;
  return (
    <div className="connect-offline-notices">
      {notices.map((notice) => (
        <p key={notice.id} role="status">
          {noticeText(notice)}{' '}
          <Button type="button" onClick={() => offlineStore.dismissNotice(notice.id)}>
            Dismiss
          </Button>
        </p>
      ))}
    </div>
  );
}
