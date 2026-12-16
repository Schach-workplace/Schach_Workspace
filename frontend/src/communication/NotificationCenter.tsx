// T026: the unified notification center panel. Items carry only ids and a
// reason (never message content); the room name comes from the rooms this
// session can already list, and opening an item re-authorizes it first.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  dndUntil,
  reasonLabels,
  type NotificationCenter as Center,
  type NotificationItem,
} from '../../../shared/communication/notifications';
import {
  browserNotificationsOn,
  disableBrowserNotifications,
  enableBrowserNotifications,
  markNotificationsRead,
  setDnd,
  webPushSupport,
} from './notifications';

function when(value: string) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return '';
  return new Date(time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export function DndControls({
  company,
  center,
  onChanged,
}: {
  company: string;
  center: Center;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function change(enabled: boolean, until?: string) {
    setBusy(true);
    setError('');
    try {
      await setDnd(company, enabled, until);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const dnd = center.dnd;
  return (
    <section className="connect-settings-block connect-dnd" aria-labelledby="connect-dnd-heading">
      <h3 id="connect-dnd-heading">Do not disturb</h3>
      <p role="status">
        {dnd.active
          ? dnd.until
            ? `Notifications are paused until ${when(dnd.until)}. Mentions still collect here.`
            : 'Notifications are paused until you resume them. Mentions still collect here.'
          : 'Notifications are on.'}
      </p>
      <div className="connect-dnd-actions">
        {dnd.active ? (
          <Button disabled={busy} onClick={() => void change(false)}>
            Resume notifications
          </Button>
        ) : (
          <>
            <Button disabled={busy} onClick={() => void change(true, dndUntil(60))}>
              Pause for 1 hour
            </Button>
            <Button disabled={busy} onClick={() => void change(true, dndUntil(8 * 60))}>
              Pause for 8 hours
            </Button>
            <Button disabled={busy} onClick={() => void change(true)}>
              Pause until I resume
            </Button>
          </>
        )}
      </div>
      {error && <small role="alert">{error}</small>}
    </section>
  );
}

export function BrowserNotifications({ userId }: { userId: string }) {
  const support = webPushSupport();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void browserNotificationsOn().then((value) => {
      if (current) setOn(value);
    });
    return () => {
      current = false;
    };
  }, []);
  async function toggle() {
    setBusy(true);
    setError('');
    try {
      if (on) await disableBrowserNotifications(userId);
      else await enableBrowserNotifications(userId);
      setOn(!on);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="connect-settings-block" aria-labelledby="connect-browser-push-heading">
      <h3 id="connect-browser-push-heading">Browser notifications</h3>
      {support === 'supported' ? (
        <>
          <p>
            {on
              ? 'This browser shows a short alert without message text. Opening it checks your access first.'
              : 'Get an alert in this browser when something needs you. Alerts never contain message text.'}
          </p>
          <Button disabled={busy || on === null} onClick={() => void toggle()}>
            {on ? 'Turn off for this browser' : 'Turn on for this browser'}
          </Button>
        </>
      ) : (
        <p>
          {support === 'insecure'
            ? 'Browser notifications need the secure https:// address of Workspace.'
            : 'This browser cannot show Workspace notifications. The center below still collects them.'}
        </p>
      )}
      {error && <small role="alert">{error}</small>}
    </section>
  );
}

export default function NotificationCenter({
  company,
  userId,
  center,
  error,
  roomName,
  onOpen,
  onChanged,
}: {
  company: string;
  userId: string;
  center: Center | null;
  error: string;
  roomName: (conversationId: string) => string | undefined;
  onOpen: (item: NotificationItem) => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [markError, setMarkError] = useState('');
  async function markAll() {
    setBusy(true);
    setMarkError('');
    try {
      await markNotificationsRead(company);
      onChanged();
    } catch (e) {
      setMarkError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!center)
    return (
      <div className="connect-notification-center">
        {error ? <p role="alert">{error}</p> : <p role="status">Loading notifications…</p>}
      </div>
    );
  const unread = center.items.filter((item) => !item.read).length;
  return (
    <div className="connect-notification-center">
      <DndControls company={company} center={center} onChanged={onChanged} />
      <BrowserNotifications userId={userId} />
      <section aria-labelledby="connect-notification-list-heading">
        <header className="connect-notification-list-heading">
          <h3 id="connect-notification-list-heading">
            Recent{unread > 0 ? ` (${unread} unread)` : ''}
          </h3>
          {unread > 0 && (
            <Button disabled={busy} onClick={() => void markAll()}>
              Mark all as read
            </Button>
          )}
        </header>
        {markError && <small role="alert">{markError}</small>}
        {error && <small role="alert">{error}</small>}
        {center.items.length === 0 ? (
          <p>Nothing needs you right now.</p>
        ) : (
          <ul className="connect-notification-list">
            {center.items.map((item) => {
              const room = roomName(item.conversationId) ?? 'a conversation';
              return (
                <li key={item.eventId}>
                  <button
                    type="button"
                    className={'connect-notification-item' + (item.read ? '' : ' unread')}
                    aria-label={`${reasonLabels[item.reason]} in ${room}${item.read ? '' : ', unread'}`}
                    onClick={() => onOpen(item)}
                  >
                    <strong>{reasonLabels[item.reason]}</strong>
                    <span>{room}</span>
                    <time dateTime={item.createdAt}>{when(item.createdAt)}</time>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
