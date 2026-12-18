// @vitest-environment happy-dom
// Connect 2.0 T017 on web: read only when viewed, read sync across devices,
// seen-by in DMs and small groups, and the company-wide receipt policy.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Connect from './Connect';
import ReceiptSettings from './ReceiptSettings';
import { clearAllDrafts } from './drafts';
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

const member = (userId: string) => ({
  userId,
  role: 'member',
  active: true,
  epoch: 1,
  readSequence: 0,
  historyFromSequence: 1,
});
const message = (sequence: number, senderId: string) => ({
  id: 'm' + sequence,
  conversationId: 'chat',
  senderId,
  body: 'Message ' + sequence,
  revision: 1,
  sequence,
  removed: false,
  replyToId: '',
  clientMessageId: 'k' + sequence,
  mediaIds: [],
  createdAt: '2026-10-10T09:00:00Z',
  updatedAt: '2026-10-10T09:00:00Z',
});
function room(
  kind: string,
  messages: ReturnType<typeof message>[],
  command: (path: string, body?: unknown, method?: string) => unknown,
  isPublic = false,
) {
  const conversation = { id: 'chat', title: 'Site', kind, public: isPublic, archived: false, forwarding: 'deny', version: 1 };
  fixture.chat = {
    ...fixture.chat,
    selected: 'chat',
    conversation,
    conversations: [conversation],
    connected: true,
    members: [member('me'), member('peer')],
    messages,
    command: vi.fn(async (path: string, body?: unknown, method?: string) => command(path, body, method)),
  };
}
beforeEach(() => {
  fixture.chat = {
    conversations: [],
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
});
afterEach(() => {
  cleanup();
  clearAllDrafts();
  vi.restoreAllMocks();
});

describe('T017 on web', () => {
  it('does not mark a visible but unfocused window as read, and reads once focused', async () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    room('group', [message(1, 'peer')], () => ({ conversations: [] }));
    render(<Connect />);
    await new Promise((r) => setTimeout(r, 50));
    const reads = () =>
      fixture.chat.command.mock.calls.filter(([path]: string[]) => path.endsWith('/read'));
    expect(reads()).toEqual([]);
    focus.mockReturnValue(true);
    fireEvent(window, new Event('focus'));
    await waitFor(() =>
      expect(fixture.chat.command).toHaveBeenCalledWith('/conversations/chat/read', { sequence: 1 }),
    );
    expect(reads()).toHaveLength(1);
  });

  it('re-reads unread counts when another device of this user read something', async () => {
    room('group', [message(1, 'peer')], () => ({ conversations: [{ conversationId: 'chat', unread: 1 }] }));
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const { rerender } = render(<Connect />);
    const attention = () =>
      fixture.chat.command.mock.calls.filter(([path]: string[]) => path.startsWith('/communication/attention')).length;
    await waitFor(() => expect(attention()).toBe(1));
    await screen.findByLabelText('1 unread messages');
    fixture.chat.command.mockImplementation(async () => ({ conversations: [{ conversationId: 'chat', unread: 0 }] }));
    fixture.chat = { ...fixture.chat, readSync: 1 };
    rerender(<Connect />);
    await waitFor(() => expect(attention()).toBe(2));
    await waitFor(() => expect(screen.queryByLabelText('1 unread messages')).toBeNull());
  });

  it('shows one sent tick, two delivered ticks and two seen ticks for individual outgoing messages', async () => {
    let peer = { userId: 'peer', read: 1, delivered: 3 };
    room('dm', [
      message(1, 'me'),
      message(2, 'peer'),
      message(3, 'me'),
      message(4, 'me'),
      { ...message(5, 'me'), removed: true },
    ], (path) =>
      path === '/conversations/chat/receipts'
        ? { available: true, members: [peer] }
        : { conversations: [] },
    );
    const { container, rerender } = render(<Connect />);
    const tick = (sequence: number) => container.querySelector(`[data-message-id="m${sequence}"] [data-receipt-state]`);
    await screen.findByRole('img', { name: 'Sent' });
    expect(tick(1)?.getAttribute('data-receipt-state')).toBe('seen');
    expect(tick(1)?.getAttribute('aria-label')).toBe('Seen');
    expect(tick(1)?.querySelector('svg.lucide-check-check')).toBeTruthy();
    expect(tick(3)?.getAttribute('data-receipt-state')).toBe('delivered');
    expect(tick(3)?.getAttribute('title')).toBe('Delivered');
    expect(tick(3)?.querySelector('svg.lucide-check-check')).toBeTruthy();
    expect(tick(4)?.getAttribute('data-receipt-state')).toBe('sent');
    expect(tick(4)?.querySelector('svg.lucide-check')).toBeTruthy();
    expect(tick(2)).toBeNull();
    expect(tick(5)).toBeNull();
    peer = { userId: 'peer', read: 4, delivered: 4 };
    fixture.chat = { ...fixture.chat, receiptSync: 1 };
    rerender(<Connect />);
    await waitFor(() => expect(tick(4)?.getAttribute('data-receipt-state')).toBe('seen'));
    expect(tick(3)?.getAttribute('data-receipt-state')).toBe('seen');
  });

  it('keeps the group seen-by detail with the check mark', async () => {
    room('group', [message(1, 'me')], (path) => path.endsWith('/receipts')
      ? { available: true, members: [{ userId: 'peer', read: 1, delivered: 1 }], hidden: 0 }
      : { conversations: [] });
    render(<Connect />);
    expect(await screen.findByRole('img', { name: 'Seen by Alex Kumar' })).toBeTruthy();
    expect(screen.getByText('Seen by Alex Kumar')).toBeTruthy();
  });

  it('removes prior receipt ticks immediately after a DM is blocked', async () => {
    room('dm', [message(1, 'me')], (path) => path.endsWith('/receipts')
      ? { available: true, members: [{ userId: 'peer', read: 1, delivered: 1 }] }
      : { conversations: [] });
    const { rerender } = render(<Connect />);
    expect(await screen.findByRole('img', { name: 'Seen' })).toBeTruthy();
    fixture.chat = {
      ...fixture.chat,
      conversation: { ...fixture.chat.conversation, postingBlocked: true },
    };
    rerender(<Connect />);
    expect(screen.queryByRole('img', { name: 'Seen' })).toBeNull();
  });

  it('never asks for receipts in a channel and shows nothing when the server says unavailable', async () => {
    room('channel', [message(1, 'me')], () => ({ conversations: [] }));
    const { container } = render(<Connect />);
    await new Promise((r) => setTimeout(r, 50));
    expect(
      fixture.chat.command.mock.calls.some(([path]: string[]) => path.endsWith('/receipts')),
    ).toBe(false);
    expect(container.querySelector('[data-receipt-state]')).toBeNull();
    cleanup();
    room('group', [message(1, 'me')], (path) =>
      path.endsWith('/receipts') ? { available: false, reason: 'opted_out', members: [] } : { conversations: [] },
    );
    const unavailable = render(<Connect />);
    await waitFor(() =>
      expect(fixture.chat.command).toHaveBeenCalledWith('/conversations/chat/receipts', undefined, 'GET'),
    );
    expect(screen.queryByText(/^Seen|^Delivered|^Sent$/)).toBeNull();
    expect(unavailable.container.querySelector('[data-receipt-state]')).toBeNull();
  });

  it('shows no ticks for a publicly visible group or an older server missing the endpoint', async () => {
    room('group', [message(1, 'me')], () => ({ conversations: [] }), true);
    const publicRoom = render(<Connect />);
    await act(async () => {});
    expect(fixture.chat.command.mock.calls.some(([path]: string[]) => path.endsWith('/receipts'))).toBe(false);
    expect(publicRoom.container.querySelector('[data-receipt-state]')).toBeNull();
    cleanup();
    room('dm', [message(1, 'me')], (path) => {
      if (path.endsWith('/receipts')) throw new Error('Not found');
      return { conversations: [] };
    });
    const oldServer = render(<Connect />);
    await waitFor(() => expect(fixture.chat.command).toHaveBeenCalledWith('/conversations/chat/receipts', undefined, 'GET'));
    expect(oldServer.container.querySelector('[data-receipt-state]')).toBeNull();
  });

  it('shows the read-only receipt policy in a private group but not in a public room', async () => {
    const answer = () => ({ conversations: [] });
    room('group', [message(1, 'peer')], answer);
    render(<Connect />);
    fireEvent.click(await screen.findByRole('button', { name: 'Conversation details' }));
    expect(await screen.findByRole('heading', { name: 'Read receipts' })).toBeTruthy();
    expect(screen.getByText('Always on')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Share read receipts' })).toBeNull();
    expect(fixture.chat.command.mock.calls.some(([path]: string[]) => path.endsWith('/receipts/preference'))).toBe(false);
    cleanup();
    room('group', [message(1, 'peer')], answer, true);
    render(<Connect />);
    fireEvent.click(await screen.findByRole('button', { name: 'Conversation details' }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('heading', { name: 'Read receipts' })).toBeNull();
    expect(
      fixture.chat.command.mock.calls.some(([path]: string[]) => path.endsWith('/receipts/preference')),
    ).toBe(false);
  });

  it('shows the receipt policy and the limit without interactive controls', () => {
    render(<ReceiptSettings limited />);
    expect(screen.getByRole('heading', { name: 'Read receipts' })).toBeTruthy();
    expect(screen.getByText('Always on')).toBeTruthy();
    expect(screen.getByText(/This conversation is too large to show read receipts/)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows both policies as always on in direct message details', async () => {
    room('dm', [message(1, 'peer')], () => ({ conversations: [] }));
    render(<Connect />);
    fireEvent.click(await screen.findByRole('button', { name: 'Conversation details' }));
    expect(screen.getByRole('heading', { name: 'Read receipts' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Last seen' })).toBeTruthy();
    expect(screen.getAllByText('Always on')).toHaveLength(2);
    expect(screen.queryByRole('checkbox', { name: 'Share read receipts' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Share when I was last online' })).toBeNull();
    expect(fixture.chat.command.mock.calls.some(([path]: string[]) => path.endsWith('/preference'))).toBe(false);
  });
});
