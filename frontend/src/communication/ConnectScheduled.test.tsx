// @vitest-environment happy-dom
// Connect 2.0 T027 fix round 1 on web: a schedule's failure reason and Cancel
// stay reachable in a read-only room, and the "Scheduled messages" overview
// lists every room's schedules without naming a room the sender lost.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Connect from './Connect';
import { clearAllDrafts } from './drafts';
import {
  capabilityKey,
  clearMessageCapabilities,
  rememberMessageCapabilities,
} from '../../../shared/communication/messageCapabilities';
import { clearScheduledMessages, LOST_ROOM_LABEL, type ScheduledMessage } from '../../../shared/communication/scheduling';

const fixture = vi.hoisted(() => ({ chat: {} as any }));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    companyId: 'company',
    session: { user: { id: 'me' } },
    mode: 'api',
    refresh: vi.fn(),
    data: {
      me: { id: 'me', name: 'Me', role: 'member' },
      people: [
        { id: 'me', name: 'Me', active: true },
        { id: 'peer', name: 'Alex Kumar', active: true },
      ],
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
vi.mock('./ConversationSettings', () => ({ default: () => null }));

const schedule = (id: string, conversationId: string, extra: Partial<ScheduledMessage> = {}): ScheduledMessage => ({
  id,
  conversationId,
  clientMessageId: 'c-' + id,
  body: 'Body ' + id,
  mentionIds: [],
  mentionAll: false,
  replyToId: '',
  sendAt: '2027-07-15T13:00:00Z',
  timeZone: 'America/New_York',
  localTime: '2027-07-15T09:00',
  status: 'scheduled',
  version: 2,
  createdAt: '',
  updatedAt: '',
  roomAccessible: true,
  ...extra,
});

const member = (userId: string) => ({ userId, role: 'member', active: true, epoch: 1, readSequence: 0, historyFromSequence: 1 });

beforeEach(() => {
  rememberMessageCapabilities(
    capabilityKey({ serverOrigin: import.meta.env.VITE_API_URL || window.location.origin, companyId: 'company', userId: 'me' }),
    { messageFormats: [], scheduledSend: true, forwarding: true },
  );
  const site = { id: 'chat', title: 'Site', kind: 'group', public: false, archived: true, forwarding: 'deny', version: 1 };
  const rows = [
    schedule('failed', 'chat', { status: 'failed', failureReason: 'not_allowed' }),
    schedule('pending', 'chat'),
    // A room the sender was removed from: the server says so; the stale
    // local list still has a title for it, which must not be shown.
    schedule('lost', 'secret-room', { roomAccessible: false, body: 'My own words' }),
  ];
  const command = vi.fn(async (path: string, body?: unknown) => {
    if (path === '/connect/v2/scheduled-messages') return { scheduledMessages: rows };
    if (path.endsWith('/cancel')) {
      const id = path.split('/').at(-2)!;
      return { scheduledMessage: { ...rows.find((r) => r.id === id)!, status: 'cancelled', body: '', version: (body as { expectedVersion: number }).expectedVersion + 1 } };
    }
    return { conversations: [] };
  });
  fixture.chat = {
    selected: 'chat',
    conversation: site,
    conversations: [site, { id: 'secret-room', title: 'Board secrets', kind: 'group', public: false, archived: false, forwarding: 'deny', version: 1 }],
    connected: true,
    members: [member('me'), member('peer')],
    messages: [],
    error: '',
    privacyEpoch: 0,
    listHasMore: false,
    hasMore: false,
    readSync: 0,
    receiptSync: 0,
    select: vi.fn(),
    refreshList: vi.fn(),
    command,
  };
});
afterEach(() => {
  cleanup();
  clearAllDrafts();
  clearScheduledMessages();
  clearMessageCapabilities();
  vi.restoreAllMocks();
});

it('keeps the failure reason and Cancel reachable in an archived (read-only) room', async () => {
  render(<Connect />);
  const list = await screen.findByRole('region', { name: 'Scheduled messages' });
  expect(screen.getByText(/This conversation is archived/)).toBeTruthy();
  expect(within(list).getByRole('alert').textContent).toMatch(/could no longer post/);
  // No edit where the sender cannot post; cancel works without posting rights.
  expect(within(list).queryByRole('button', { name: 'Edit' })).toBeNull();
  fireEvent.click(within(list).getByRole('button', { name: 'Cancel schedule' }));
  await waitFor(() =>
    expect(fixture.chat.command).toHaveBeenCalledWith('/connect/v2/scheduled-messages/pending/cancel', { expectedVersion: 2 }),
  );
  await within(list).findByText('Scheduled message cancelled.');
});

it('lists every room in the overview and never names a room the sender lost', async () => {
  render(<Connect />);
  await screen.findByRole('region', { name: 'Scheduled messages' });
  fireEvent.click(screen.getByRole('button', { name: /^Scheduled messages/ }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('My own words');
  expect(within(dialog).getByText('To ' + LOST_ROOM_LABEL)).toBeTruthy();
  expect(within(dialog).queryByText(/Board secrets/)).toBeNull();
  expect(within(dialog).getAllByText('To Site').length).toBe(2);
  // Failed first; Open conversation only for rooms the sender can open.
  const items = within(dialog).getAllByRole('listitem');
  expect(items[0].textContent).toMatch(/could no longer post/);
  const lost = items.find((li) => li.textContent?.includes('My own words'))!;
  expect(within(lost).queryByRole('button', { name: 'Open conversation' })).toBeNull();
  expect(within(lost).queryByRole('button', { name: 'Edit' })).toBeNull();
  fireEvent.click(within(lost).getByRole('button', { name: 'Cancel schedule' }));
  await waitFor(() =>
    expect(fixture.chat.command).toHaveBeenCalledWith('/connect/v2/scheduled-messages/lost/cancel', { expectedVersion: 2 }),
  );
  const site = items.find((li) => li.textContent?.includes('Body pending'))!;
  fireEvent.click(within(site).getByRole('button', { name: 'Open conversation' }));
  expect(fixture.chat.select).toHaveBeenCalledWith('chat');
});
