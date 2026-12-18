// @vitest-environment happy-dom
// Connect 2.0 T026 on web: the notification center and the room level.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { NotificationCenter as Center } from '../../../shared/communication/notifications';

const api = vi.hoisted(() => ({ calls: [] as { path: string; method?: string; body?: unknown }[] }));
vi.mock('../data/api', () => ({
  request: vi.fn(async (path: string, options: { method?: string; body?: unknown } = {}) => {
    api.calls.push({ path, method: options.method, body: options.body });
    if (path.endsWith('/dnd'))
      return { dnd: { enabled: (options.body as { enabled: boolean }).enabled, until: '', active: true } };
    if (path === '/communication/web-push') return { enabled: false, reason: 'not_configured' };
    return {};
  }),
}));
vi.mock('./realtime', () => ({ setRealtimeDnd: vi.fn() }));

import NotificationCenter from './NotificationCenter';
import RoomNotificationSettings from './RoomNotificationSettings';

beforeEach(() => {
  api.calls = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const center = (over: Partial<Center> = {}): Center => ({
  items: [
    {
      eventId: 'event-1',
      conversationId: 'room-1',
      kind: 'message_created',
      reason: 'mention',
      messageId: 'message-1',
      createdAt: '2026-12-16T10:00:00Z',
      read: false,
    },
    {
      eventId: 'event-2',
      conversationId: 'room-unknown',
      kind: 'message_created',
      reason: 'thread_reply',
      messageId: 'message-2',
      threadRootId: 'message-0',
      createdAt: '2026-12-16T09:00:00Z',
      read: true,
    },
  ],
  summary: { badge: 1, mentions: 1, total: 1, capped: false },
  dnd: { enabled: false, until: '', active: false },
  ...over,
});

it('lists reasons and room names only, opens an item and marks everything read', async () => {
  const onOpen = vi.fn();
  const onChanged = vi.fn();
  render(
    <NotificationCenter
      company="company-1"
      userId="user-a"
      center={center()}
      error=""
      roomName={(id) => (id === 'room-1' ? 'Design' : undefined)}
      onOpen={onOpen}
      onChanged={onChanged}
    />,
  );
  const mention = screen.getByRole('button', { name: 'Mentioned you in Design, unread' });
  expect(screen.getByRole('button', { name: /in a conversation$/ })).toBeTruthy();
  fireEvent.click(mention);
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'event-1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.calls).toContainEqual({
    path: '/companies/company-1/communication/notifications/read',
    method: 'POST',
    body: { all: true },
  });
});

it('pauses and resumes notifications with do not disturb', async () => {
  const onChanged = vi.fn();
  const { rerender } = render(
    <NotificationCenter
      company="company-1"
      userId="user-a"
      center={center()}
      error=""
      roomName={() => undefined}
      onOpen={vi.fn()}
      onChanged={onChanged}
    />,
  );
  expect(screen.queryByText('Notifications are on.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Notification settings' }));
  expect(screen.getByText('Notifications are on.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Pause until I resume' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.calls.at(-1)).toMatchObject({ method: 'PUT', body: { enabled: true } });
  fireEvent.click(screen.getByRole('button', { name: 'Pause for 1 hour' }));
  await waitFor(() => expect(api.calls.at(-1)?.body).toMatchObject({ enabled: true, until: expect.any(String) }));
  rerender(
    <NotificationCenter
      company="company-1"
      userId="user-a"
      center={center({ dnd: { enabled: true, until: '', active: true } })}
      error=""
      roomName={() => undefined}
      onOpen={vi.fn()}
      onChanged={onChanged}
    />,
  );
  expect(screen.getByText(/paused until you resume them/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Resume notifications' }));
  await waitFor(() => expect(api.calls.at(-1)).toMatchObject({ body: { enabled: false } }));
});

it('shows browser notification activation before opening settings or loading the center', async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => undefined },
  });
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal('Notification', { permission: 'default', requestPermission: vi.fn() });
  try {
    const props = {
      company: 'company-1', userId: 'user-a', error: '', roomName: () => undefined,
      onOpen: vi.fn(), onChanged: vi.fn(),
    };
    const { rerender } = render(<NotificationCenter {...props} center={null} />);
    const button = await screen.findByRole('button', { name: 'Turn on for this browser' });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    rerender(<NotificationCenter {...props} center={center()} />);
    expect(screen.getByRole('button', { name: 'Turn on for this browser' })).toBe(button);
    fireEvent.click(button);
    expect(await screen.findByText(/Browser notifications are not set up on this server/)).toBeTruthy();
    expect(api.calls.some((call) => call.path === '/communication/web-push')).toBe(true);
  } finally {
    if (original) Object.defineProperty(navigator, 'serviceWorker', original);
    else Reflect.deleteProperty(navigator, 'serviceWorker');
  }
});

it('loads and saves the room level through the room-scoped command', async () => {
  let stored: string | null = null;
  const command = vi.fn(async (_path: string, body?: unknown) => {
    if (body) stored = (body as { level: string }).level === 'default' ? null : (body as { level: string }).level;
    return { level: stored ?? 'all', default: 'all', explicit: stored !== null };
  });
  render(<RoomNotificationSettings conversationId="room-1" command={command as never} />);
  const trigger = await screen.findByLabelText('Notifications for this conversation');
  expect(trigger.textContent).toContain('Default (All messages)');
  expect(command).toHaveBeenCalledWith('/conversations/room-1/notifications', undefined, 'GET');
  expect(screen.getByText(/Personal mentions always reach you/)).toBeTruthy();
});
