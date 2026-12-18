// @vitest-environment happy-dom
// Connect 2.0 T026.03 on web: a notification link opens only after the
// server re-authorizes it for this session; otherwise nothing about the room
// is shown. The rail shows the server badge and opens the center.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Connect from './Connect';

const fixture = vi.hoisted(() => ({
  chat: {} as any,
  switchCompany: vi.fn(async () => {}),
  resolve: vi.fn(),
  markRead: vi.fn(async () => {}),
}));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    companyId: 'company',
    session: { user: { id: 'me' }, companies: [{ id: 'company' }, { id: 'other' }] },
    switchCompany: fixture.switchCompany,
    mode: 'api',
    refresh: vi.fn(),
    data: {
      me: { id: 'me', name: 'Me', role: 'member' },
      people: [{ id: 'me', name: 'Me', active: true }],
      departments: [],
      company: { timezone: 'Asia/Kolkata' },
      expenseCategories: [],
    },
  }),
}));
vi.mock('./store', () => ({ useCommunication: () => fixture.chat }));
vi.mock('./Calls', () => ({ default: ({ children }: { children: () => unknown }) => children() }));
vi.mock('./readiness', () => ({
  useCommunicationReadiness: () => ({ readiness: null, recheck: async () => null }),
}));
vi.mock('./MediaComposer', () => ({ default: () => null }));
// T036: the meeting reminder dialog has its own tests (MeetingScheduler.test.tsx).
vi.mock('./MeetingScheduler', () => ({
  viewerTimeZone: () => 'UTC',
  MeetingReminderDialog: (p: { meetingId: string; occurrenceId: string }) => (
    <div role="dialog" aria-label="Meeting reminder">
      {p.meetingId}:{p.occurrenceId}
    </div>
  ),
}));
vi.mock('./ConversationSettings', () => ({ default: () => null }));
vi.mock('./notifications', () => ({
  useNotificationCenter: () => ({
    center: {
      items: [
        {
          eventId: 'event-1',
          conversationId: 'room',
          kind: 'message_created',
          reason: 'mention',
          messageId: 'm1',
          createdAt: '2026-12-16T10:00:00Z',
          read: false,
        },
      ],
      summary: { badge: 3, mentions: 1, total: 3, capped: false },
      dnd: { enabled: false, until: '', active: false },
    },
    error: '',
    refresh: vi.fn(),
  }),
  resolveNotificationTarget: fixture.resolve,
  markNotificationsRead: fixture.markRead,
  notificationsChanged: vi.fn(),
  setDnd: vi.fn(),
  webPushSupport: () => 'unsupported',
  browserNotificationsOn: async () => false,
  enableBrowserNotifications: vi.fn(),
  disableBrowserNotifications: vi.fn(),
}));

beforeEach(() => {
  const conversation = { id: 'room', title: 'Design', kind: 'channel', public: false, archived: false, forwarding: 'deny', version: 1 };
  fixture.chat = {
    conversations: [conversation],
    selected: '',
    conversation: null,
    members: [],
    messages: [],
    connected: false,
    error: '',
    privacyEpoch: 0,
    listHasMore: false,
    hasMore: false,
    readSync: 0,
    receiptSync: 0,
    select: vi.fn(),
    refreshList: vi.fn(),
    command: vi.fn(async () => ({ conversations: [] })),
  };
  fixture.resolve.mockReset();
  fixture.markRead.mockClear();
  fixture.switchCompany.mockClear();
});
afterEach(() => {
  cleanup();
  window.location.hash = '';
});

it('opens a re-authorized notification link and clears it from the address', async () => {
  fixture.resolve.mockResolvedValue({
    companyId: 'company',
    conversationId: 'room',
    eventId: 'event-1',
    kind: 'message_created',
    messageId: 'm2',
    threadRootId: 'm1',
  });
  window.location.hash = '#connect?company=company&notification=event-1';
  render(<Connect />);
  await waitFor(() => expect(fixture.chat.select).toHaveBeenCalledWith('room'));
  expect(fixture.resolve).toHaveBeenCalledWith('company', 'event-1');
  expect(fixture.markRead).toHaveBeenCalledWith('company', ['event-1']);
  expect(window.location.hash).toBe('#connect');
});

it('shows a neutral notice and opens nothing when the notification no longer resolves', async () => {
  fixture.resolve.mockResolvedValue(null);
  window.location.hash = '#connect?company=company&notification=event-gone';
  render(<Connect />);
  expect(await screen.findByText('This notification is no longer available.')).toBeTruthy();
  expect(fixture.chat.select).not.toHaveBeenCalledWith('room');
  expect(fixture.markRead).not.toHaveBeenCalled();
});

it('switches to a company of this session first, and refuses a foreign company', async () => {
  window.location.hash = '#connect?company=other&notification=event-1';
  render(<Connect />);
  await waitFor(() => expect(fixture.switchCompany).toHaveBeenCalledWith('other'));
  expect(fixture.resolve).not.toHaveBeenCalled();
  cleanup();
  window.location.hash = '#connect?company=foreign&notification=event-1';
  render(<Connect />);
  expect(await screen.findByText('This notification is no longer available.')).toBeTruthy();
  expect(fixture.resolve).not.toHaveBeenCalled();
});

it('shows the server badge in the rail and opens an item through the same check', async () => {
  fixture.resolve.mockResolvedValue(null);
  render(<Connect />);
  const open = screen.getByRole('button', { name: 'Notifications, 3 unread' });
  expect(open.textContent).toContain('3');
  fireEvent.click(open);
  fireEvent.click(await screen.findByRole('button', { name: 'Mentioned you in Design, unread' }));
  await waitFor(() => expect(fixture.resolve).toHaveBeenCalledWith('company', 'event-1'));
  expect(await screen.findByText('This notification is no longer available.')).toBeTruthy();
});

it('opens a meeting reminder at its occurrence, with the join dialog over the room', async () => {
  fixture.resolve.mockResolvedValue({
    companyId: 'company',
    conversationId: 'room',
    eventId: 'event-r',
    kind: 'meeting_reminder',
    meetingId: 'meet-1',
    occurrenceId: 'occ-1',
  });
  window.location.hash = '#connect?company=company&notification=event-r';
  render(<Connect />);
  expect((await screen.findByRole('dialog', { name: 'Meeting reminder' })).textContent).toBe('meet-1:occ-1');
  expect(fixture.chat.select).toHaveBeenCalledWith('room');
});
