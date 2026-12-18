// @vitest-environment happy-dom
// Connect 2.0 T017 on web: read only when viewed, read sync across devices,
// seen-by in DMs and small groups, and the receipt opt-out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  it('shows seen-by under the latest own message in a DM and refreshes on a receipt hint', async () => {
    let peer = { userId: 'peer', read: 1, delivered: 2 };
    room('dm', [message(1, 'peer'), message(2, 'me')], (path) =>
      path === '/conversations/chat/receipts'
        ? { available: true, members: [peer] }
        : { conversations: [] },
    );
    const { rerender } = render(<Connect />);
    expect(await screen.findByText('Delivered')).toBeTruthy();
    peer = { userId: 'peer', read: 2, delivered: 2 };
    fixture.chat = { ...fixture.chat, receiptSync: 1 };
    rerender(<Connect />);
    expect(await screen.findByText('Seen')).toBeTruthy();
  });

  it('never asks for receipts in a channel and shows nothing when the server says unavailable', async () => {
    room('channel', [message(1, 'me')], () => ({ conversations: [] }));
    render(<Connect />);
    await new Promise((r) => setTimeout(r, 50));
    expect(
      fixture.chat.command.mock.calls.some(([path]: string[]) => path.endsWith('/receipts')),
    ).toBe(false);
    cleanup();
    room('group', [message(1, 'me')], (path) =>
      path.endsWith('/receipts') ? { available: false, reason: 'opted_out', members: [] } : { conversations: [] },
    );
    render(<Connect />);
    await waitFor(() =>
      expect(fixture.chat.command).toHaveBeenCalledWith('/conversations/chat/receipts', undefined, 'GET'),
    );
    expect(screen.queryByText(/^Seen|^Delivered|^Sent$/)).toBeNull();
  });

  it('offers the receipt setting in a private group but not in a public room', async () => {
    const answer = (path: string) =>
      path.endsWith('/receipts/preference') ? { shareReceipts: true } : { conversations: [] };
    room('group', [message(1, 'peer')], answer);
    render(<Connect />);
    fireEvent.click(await screen.findByRole('button', { name: 'Conversation details' }));
    expect(await screen.findByRole('checkbox', { name: 'Share read receipts' })).toBeTruthy();
    cleanup();
    room('group', [message(1, 'peer')], answer, true);
    render(<Connect />);
    fireEvent.click(await screen.findByRole('button', { name: 'Conversation details' }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('checkbox', { name: 'Share read receipts' })).toBeNull();
    expect(
      fixture.chat.command.mock.calls.some(([path]: string[]) => path.endsWith('/receipts/preference')),
    ).toBe(false);
  });

  it('lets a person turn off sharing read receipts (reciprocal)', async () => {
    const command = vi.fn(async (_path: string, body?: unknown) =>
      body ? { shareReceipts: (body as { shareReceipts: boolean }).shareReceipts } : { shareReceipts: true },
    );
    render(<ReceiptSettings command={command as never} />);
    const box = await screen.findByRole('checkbox', { name: 'Share read receipts' });
    expect(box.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(box);
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith('/connect/v2/receipts/preference', { shareReceipts: false }, 'PATCH'),
    );
    expect(await screen.findByText(/you do not see their read receipts/)).toBeTruthy();
  });
});
