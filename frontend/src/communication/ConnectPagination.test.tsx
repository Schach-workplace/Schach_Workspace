// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Connect from './Connect';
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
vi.mock('./MediaComposer', () => ({ default: () => null }));
vi.mock('./ConversationSettings', () => ({ default: () => null }));
const message = {
  id: 'msg',
  conversationId: 'chat',
  senderId: 'peer',
  body: 'Discuss the site visit',
  revision: 1,
  sequence: 1,
  removed: false,
  replyToId: '',
  clientMessageId: 'key',
  mediaIds: [],
  createdAt: '2026-10-10T09:00:00Z',
  updatedAt: '2026-10-10T09:00:00Z',
};
const room = (n: number) => ({
  id: 'room' + String(n).padStart(3, '0'),
  title: 'Room ' + n,
  kind: 'group',
  public: false,
  archived: false,
  forwarding: 'deny',
  version: 1,
});
const rooms = Array.from({ length: 130 }, (_, i) => room(i + 1));
const batchIds = (path: string) =>
  decodeURIComponent(path.split('conversationIds=')[1] ?? '')
    .split(',')
    .filter(Boolean);
beforeEach(() => {
  fixture.chat = {
    conversations: rooms,
    selected: '',
    conversation: null,
    members: [],
    messages: [],
    connected: false,
    error: '',
    privacyEpoch: 0,
    listHasMore: false,
    hasMore: false,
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
describe('Connect unread and thread pagination (T009)', () => {
  it('requests unread summaries for every loaded room, including beyond the first 100', async () => {
    fixture.chat.command = vi.fn(async (path: string) => ({
      conversations: batchIds(path).map((conversationId) => ({
        conversationId,
        unread: conversationId === 'room125' ? 3 : 0,
      })),
    }));
    render(<Connect />);
    const badge = await screen.findByLabelText('3 unread messages');
    expect(badge.textContent).toBe('3');
    const attention = fixture.chat.command.mock.calls
      .map(([path]: string[]) => path)
      .filter((path: string) => path.startsWith('/communication/attention'));
    expect(attention.every((path: string) => path.includes('conversationIds='))).toBe(true);
    expect(attention.flatMap(batchIds)).toHaveLength(130);
    expect(Math.max(...attention.map((path: string) => batchIds(path).length))).toBeLessThanOrEqual(
      100,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Unread' }));
    expect(screen.getByRole('button', { name: /^Room 125/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Room 1\b/ })).toBeNull();
  });
  it('keeps rooms with unknown unread counts in the unread filter and never shows 0', async () => {
    fixture.chat.command = vi.fn(async (path: string) => {
      const ids = batchIds(path);
      if (ids.includes('room101')) throw Object.assign(Error('Unavailable'), { status: 503 });
      return { conversations: ids.map((conversationId) => ({ conversationId, unread: 0 })) };
    });
    render(<Connect />);
    await waitFor(() =>
      expect(
        fixture.chat.command.mock.calls.some(([path]: string[]) =>
          batchIds(path).includes('room101'),
        ),
      ).toBe(true),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Unread' }));
    expect(screen.queryByRole('button', { name: /^Room 1\b/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Room 101/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Room 130/ })).toBeTruthy();
    expect(screen.queryByLabelText(/^0 unread/)).toBeNull();
  });
  it('drops a stale count when its batch fails, announces it unavailable, and offers retry', async () => {
    let failing = false;
    fixture.chat.command = vi.fn(async (path: string) => {
      const ids = batchIds(path);
      if (failing && ids.includes('room101')) throw Error('Summaries unavailable');
      return {
        conversations: ids.map((conversationId) => ({
          conversationId,
          unread: conversationId === 'room120' ? 3 : 0,
        })),
      };
    });
    const { rerender } = render(<Connect />);
    await screen.findByLabelText('3 unread messages');
    failing = true;
    // Loading one more room triggers a fresh summary pass, whose second batch fails.
    fixture.chat = { ...fixture.chat, conversations: [...rooms, room(131)] };
    rerender(<Connect />);
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toContain('Some unread counts are unavailable');
    // The failed batch's rooms show no count and never 0: they are announced as unavailable.
    expect(screen.queryByLabelText('3 unread messages')).toBeNull();
    const room120 = screen.getByRole('button', { name: /^Room 120\b/ });
    expect(room120.textContent).toContain('Unread count unavailable');
    expect(room120.querySelector('.connect-unread')).toBeNull();
    expect(screen.getByRole('button', { name: /^Room 1\b/ }).textContent).not.toContain(
      'Unread count unavailable',
    );
    expect(screen.queryByLabelText(/^0 unread/)).toBeNull();
    failing = false;
    fireEvent.click(within(notice).getByRole('button', { name: 'Retry unread counts' }));
    expect(await screen.findByLabelText('3 unread messages')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('does not treat a backgrounded page as a summary failure', async () => {
    fixture.chat.command = vi.fn(async (path: string) => ({
      conversations: batchIds(path).map((conversationId) => ({
        conversationId,
        unread: conversationId === 'room120' ? 3 : 0,
      })),
    }));
    const { rerender } = render(<Connect />);
    await screen.findByLabelText('3 unread messages');
    const calls = fixture.chat.command.mock.calls.length;
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fixture.chat = { ...fixture.chat, conversations: [...rooms, room(131)] };
    rerender(<Connect />);
    expect(fixture.chat.command.mock.calls.length).toBe(calls);
    expect(screen.getByLabelText('3 unread messages')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('loads older thread replies with the server cursor and shows them oldest first', async () => {
    const reply = (n: number) => ({
      ...message,
      id: 'reply' + n,
      sequence: n + 1,
      replyToId: 'msg',
      body: 'Reply ' + n,
    });
    fixture.chat = {
      ...fixture.chat,
      conversations: [],
      selected: 'chat',
      conversation: { ...room(0), id: 'chat', title: 'Site' },
      members: [
        {
          userId: 'me',
          role: 'member',
          active: true,
          epoch: 1,
          readSequence: 0,
          historyFromSequence: 1,
        },
      ],
      messages: [message],
      command: vi.fn(async (path: string) => {
        if (path === '/conversations/chat/messages/msg/thread')
          // Newest-first like the server; a second page exists.
          return {
            root: message,
            messages: [reply(3), reply(2)],
            cursor: 'older key',
            hasMore: true,
          };
        if (path === '/conversations/chat/messages/msg/thread?cursor=older%20key')
          return { root: message, messages: [reply(1)], cursor: 'end', hasMore: false };
        return { conversations: [] };
      }),
    };
    render(<Connect />);
    fireEvent.click(screen.getByRole('button', { name: 'Open thread' }));
    const thread = await screen.findByRole('dialog', { name: 'Thread' });
    const bodies = () =>
      within(thread)
        .getAllByRole('article')
        .map((a) => a.querySelector('p')?.textContent);
    expect(bodies()).toEqual(['Reply 2', 'Reply 3']);
    fireEvent.click(within(thread).getByRole('button', { name: 'Load older replies' }));
    await waitFor(() => expect(bodies()).toEqual(['Reply 1', 'Reply 2', 'Reply 3']));
    expect(within(thread).queryByRole('button', { name: /older replies/ })).toBeNull();
  });
  it('closes the thread when an older-reply cursor is rejected after a permission change', async () => {
    fixture.chat = {
      ...fixture.chat,
      conversations: [],
      selected: 'chat',
      conversation: { ...room(0), id: 'chat', title: 'Site' },
      members: [
        {
          userId: 'me',
          role: 'member',
          active: true,
          epoch: 1,
          readSequence: 0,
          historyFromSequence: 1,
        },
      ],
      messages: [message],
      command: vi.fn(async (path: string) => {
        if (path.endsWith('/thread'))
          return {
            root: message,
            messages: [{ ...message, id: 'r', sequence: 2, replyToId: 'msg', body: 'Visible' }],
            cursor: 'k',
            hasMore: true,
          };
        if (path.includes('/thread?cursor='))
          throw Object.assign(Error('Permissions or history changed.'), { status: 409 });
        return { conversations: [] };
      }),
    };
    render(<Connect />);
    fireEvent.click(screen.getByRole('button', { name: 'Open thread' }));
    const thread = await screen.findByRole('dialog', { name: 'Thread' });
    fireEvent.click(within(thread).getByRole('button', { name: 'Load older replies' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Thread' })).toBeNull());
    expect(screen.getByRole('alert').textContent).toContain('Permissions or history changed.');
  });
});
