// T026: the unified notification center panel. Items carry only ids and a
// reason (never message content); the room name comes from the rooms this
// session can already list, and opening an item re-authorizes it first.
import { useEffect, useId, useState } from 'react';
import { AtSign, Bell, CalendarDays, MessageSquare, Phone, Settings2 } from 'lucide-react';
import { Alert, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import {
  dndUntil,
  itemReason,
  type NotificationCenter as Center,
  type NotificationItem,
} from '../../../shared/communication/notifications';
import {
  browserNotificationsOn,
  disableBrowserNotifications,
  enableBrowserNotifications,
  markNotificationsRead,
  setDnd,
  showBrowserTestNotification,
  webPushSupport,
} from './notifications';

const reasonIcons: Record<NotificationItem['reason'], typeof MessageSquare> = {
  mention: AtSign,
  mention_all: AtSign,
  thread_reply: MessageSquare,
  direct: MessageSquare,
  message: MessageSquare,
  call: Phone,
  meeting_reminder: CalendarDays,
  meeting_invitation: CalendarDays,
  meeting_lobby: CalendarDays,
};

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
    <section className="grid gap-2" aria-labelledby="connect-dnd-heading">
      <h4 className="font-semibold" id="connect-dnd-heading">Do not disturb</h4>
      <p className="text-sm text-muted-foreground" role="status">
        {dnd.active
          ? dnd.until
            ? `Notifications are paused until ${when(dnd.until)}. Mentions still collect here.`
            : 'Notifications are paused until you resume them. Mentions still collect here.'
          : 'Notifications are on.'}
      </p>
      <div className="flex flex-wrap gap-2">
        {dnd.active ? (
          <Button variant="outline" disabled={busy} onClick={() => void change(false)}>
            Resume notifications
          </Button>
        ) : (
          <>
            <Button variant="outline" disabled={busy} onClick={() => void change(true, dndUntil(60))}>
              Pause for 1 hour
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void change(true, dndUntil(8 * 60))}>
              Pause for 8 hours
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void change(true)}>
              Pause until I resume
            </Button>
          </>
        )}
      </div>
      {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
    </section>
  );
}

export function BrowserNotifications({ userId }: { userId: string }) {
  const headingId = useId();
  const support = webPushSupport();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void browserNotificationsOn(userId).then((value) => {
      if (current) setOn(value);
    });
    return () => {
      current = false;
    };
  }, [userId]);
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
  async function testAlert(kind: 'chat' | 'inbox') {
    setError('');
    try {
      await showBrowserTestNotification(kind);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const description = {
    supported: 'Get browser alerts without showing message text.',
    insecure: 'Browser alerts require the HTTPS address of Workspace.',
    unsupported: 'This browser cannot show Workspace alerts.',
  }[support];
  return (
    <section className="grid gap-2" aria-labelledby={headingId}>
      <h4 className="font-semibold" id={headingId}>Browser notifications</h4>
      <p className="text-sm text-muted-foreground">{on ? 'Browser notifications are enabled for chat messages and eligible Inbox updates.' : description}</p>
      {support === 'supported' && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="button button-secondary" disabled={busy || on === null} onClick={() => void toggle()}>
            {on ? 'Turn off for this browser' : 'Turn on for this browser'}
          </Button>
          {on && <>
            <Button variant="outline" className="button button-secondary" disabled={busy} onClick={() => void testAlert('chat')}>Test chat alert</Button>
            <Button variant="outline" className="button button-secondary" disabled={busy} onClick={() => void testAlert('inbox')}>Test Inbox alert</Button>
          </>}
        </div>
      )}
      {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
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
  const unread = center?.items.filter((item) => !item.read).length ?? 0;
  return (
    <Collapsible className="grid gap-3">
      <div className="rounded-lg border bg-muted/30 p-3">
        <BrowserNotifications userId={userId} />
      </div>
      {!center ? error ? (
        <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>
      ) : (
        <div className="grid gap-2" role="status">
          <span className="sr-only">Loading notifications…</span>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : <>
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex items-center gap-2">
          <h3 id="connect-notification-list-heading" className="font-semibold">Recent activity</h3>
          {unread > 0 && <Badge variant="secondary">{unread} unread</Badge>}
        </div>
        <div className="flex items-center gap-1">
          {unread > 0 && (
            <Button variant="ghost" disabled={busy} onClick={() => void markAll()}>
              Mark all as read
            </Button>
          )}
          <CollapsibleTrigger asChild>
            <Button variant="outline" size="lg" aria-label="Notification settings">
              <Settings2 data-icon="inline-start" aria-hidden="true" />
              Settings
            </Button>
          </CollapsibleTrigger>
        </div>
      </header>
      <CollapsibleContent>
        <div className="grid gap-3 rounded-lg border bg-muted/30 p-3">
          <DndControls company={company} center={center} onChanged={onChanged} />
        </div>
      </CollapsibleContent>
      {markError && <Alert variant="destructive"><AlertTitle>{markError}</AlertTitle></Alert>}
      {error && <Alert variant="destructive"><AlertTitle>{error}</AlertTitle></Alert>}
      <section aria-labelledby="connect-notification-list-heading">
        {center.items.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon"><Bell aria-hidden="true" /></EmptyMedia>
              <EmptyTitle>Nothing needs you right now.</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="grid list-none gap-1 p-0">
            {center.items.map((item) => {
              const room = roomName(item.conversationId) ?? 'a conversation';
              const reason = itemReason(item);
              const Icon = reasonIcons[item.reason];
              return (
                <li key={item.eventId}>
                  <Button
                    type="button"
                    variant="ghost"
                    className="grid h-auto w-full grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1 px-2.5 py-2.5 text-left whitespace-normal data-[unread=true]:bg-primary/5 data-[unread=true]:hover:bg-primary/10 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center"
                    data-unread={!item.read}
                    aria-label={`${reason} in ${room}${item.read ? '' : ', unread'}`}
                    onClick={() => onOpen(item)}
                  >
                    <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                      <Icon aria-hidden="true" />
                    </span>
                    <span className="grid min-w-0 gap-0.5">
                      <span className="flex items-baseline gap-2">
                        {!item.read && <span aria-hidden="true" className="size-1.5 shrink-0 self-center rounded-full bg-primary" />}
                        <strong className="font-semibold break-words">{reason}</strong>
                      </span>
                      <span className="text-xs break-words text-muted-foreground">{room}</span>
                    </span>
                    <time className="col-start-2 text-xs text-muted-foreground sm:col-start-3 sm:text-right" dateTime={item.createdAt}>
                      {when(item.createdAt)}
                    </time>
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      </>}
    </Collapsible>
  );
}
