// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import Connect from './Connect';
import { clearAllDrafts } from './drafts';
// T022: thread follow/unread, forum topics, thread list, root removal and
// message jumps on the web client.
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
const message = (n: number, extra: Record<string, unknown> = {}) => ({
  id: 'm' + n,
  conversationId: 'chat',
  senderId: 'peer',
  body: 'Message ' + n,
  revision: 1,
  sequence: n,
  removed: false,
  replyToId: '',
  clientMessageId: 'key' + n,
  mediaIds: [],
  createdAt: '2026-10-10T09:00:00Z',
  updatedAt: '2026-10-10T09:00:00Z',
  ...extra,
});
const root = message(1, { body: 'How do we book the site visit?' });
const reply = (n: number) => message(n, { replyToId: 'm1', body: 'Reply ' + n });
const summary = (extra: Record<string, unknown> = {}) => ({
  rootId: 'm1',
  replyCount: 2,
  lastReplySequence: 3,
  participantIds: ['peer'],
  following: true,
  followState: 'participating',
  unread: 2,
  readSequence: 1,
  tags: [],
  resolved: false,
  revision: 1,
  forum: false,
  canFollow: true,
  canEdit: false,
  ...extra,
});
const conversation = (extra: Record<string, unknown> = {}) => ({
  id: 'chat',
  title: 'Site',
  kind: 'channel',
  public: false,
  archived: false,
  forwarding: 'deny',
  version: 1,
  permissions: { post: true, react: true, removeOwn: true },
  ...extra,
});
function setChat(extra: Record<string, unknown>) {
  fixture.chat = {
    conversations: [],
    selected: 'chat',
    conversation: conversation(),
    members: [
      { userId: 'me', role: 'member', active: true, epoch: 1, readSequence: 0, historyFromSequence: 1 },
    ],
    messages: [root],
    connected: false,
    error: '',
    privacyEpoch: 0,
    listHasMore: false,
    hasMore: false,
    olderBusy: false,
    select: vi.fn(),
    refreshList: vi.fn(),
    loadMore: vi.fn(async () => {}),
    ...extra,
  };
}
beforeEach(() => {
  window.location.hash = '';
  setChat({ command: vi.fn(async () => ({ conversations: [] })) });
});
afterEach(() => {
  cleanup();
  clearAllDrafts();
  vi.restoreAllMocks();
  window.location.hash = '';
});
const calls = (path: string) =>
  fixture.chat.command.mock.calls.filter(([p]: string[]) => p === path);

describe('Connect threads, forum and follow (T022)', () => {
  it('shows follow state and unread replies, advances the thread read and unfollows', async () => {
    let current = summary();
    setChat({
      command: vi.fn(async (path: string, body?: any) => {
        if (path === '/conversations/chat/messages/m1/thread')
          return { root, messages: [reply(3), reply(2)], hasMore: false, cursor: 'c', thread: current };
        if (path === '/conversations/chat/messages/m1/thread/read') {
          current = summary({ unread: 0, readSequence: body.sequence });
          return { thread: current };
        }
        if (path === '/conversations/chat/messages/m1/thread/follow') {
          current = summary({ following: body.following, followState: 'unfollowed', unread: 0, readSequence: 3 });
          return { thread: current };
        }
        return { conversations: [] };
      }),
    });
    render(<Connect />);
    fireEvent.click(screen.getByRole('button', { name: 'Open thread' }));
    const thread = await screen.findByRole('dialog', { name: 'Thread' });
    expect(within(thread).getByText('2 replies · Following (you take part)')).toBeTruthy();
    // Viewing the replies sends the newest loaded sequence once.
    await waitFor(() => expect(calls('/conversations/chat/messages/m1/thread/read')).toHaveLength(1));
    expect(calls('/conversations/chat/messages/m1/thread/read')[0][1]).toEqual({ sequence: 3 });
    const toggle = within(thread).getByRole('button', { name: 'Unfollow thread' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(toggle);
    const follow = await within(thread).findByRole('button', { name: 'Follow thread' });
    expect(follow.getAttribute('aria-pressed')).toBe('false');
    expect(calls('/conversations/chat/messages/m1/thread/follow')[0][1]).toEqual({ following: false });
    expect(within(thread).getByText('2 replies · Not following')).toBeTruthy();
  });

  it('marks automated messages in the timeline and the thread, never a person’s (T050)', async () => {
    const automation = { workflowId: 'wfl', workflowName: 'Intake bot' };
    const automatedRoot = { ...root, senderId: 'me', automation };
    setChat({
      messages: [automatedRoot, message(5, { body: 'Typed by Alex' })],
      command: vi.fn(async (path: string) =>
        path === '/conversations/chat/messages/m1/thread'
          ? { root: automatedRoot, messages: [{ ...reply(3), automation }, reply(2)], hasMore: false, cursor: 'c', thread: summary() }
          : { conversations: [] },
      ),
    });
    const { container } = render(<Connect />);
    const row = (id: string) => container.querySelector(`[data-message-id="${id}"]`)!;
    expect(row('m1').querySelector('.connect-automated')?.textContent).toBe('Automated · Intake bot');
    expect(row('m5').querySelector('.connect-automated')).toBeNull();
    // Its publisher may remove it, never rewrite it.
    fireEvent.click(within(row('m1') as HTMLElement).getByRole('button', { name: /^More actions/ }));
    const menu = await screen.findByRole('dialog', { name: 'Message actions' });
    expect(within(menu).getByRole('button', { name: 'Remove' })).toBeTruthy();
    expect(within(menu).queryByRole('button', { name: 'Edit' })).toBeNull();
    fireEvent.click(within(menu).getByRole('button', { name: /close/i }));
    fireEvent.click(within(row('m1') as HTMLElement).getByRole('button', { name: 'Open thread' }));
    const thread = await screen.findByRole('dialog', { name: 'Thread' });
    // The root and one of the two replies.
    expect(thread.querySelectorAll('.connect-automated')).toHaveLength(2);
    expect(thread.querySelector('[data-thread-reply-id="m2"] .connect-automated')).toBeNull();
  });

  it('lets a topic author tag and resolve a forum topic', async () => {
    let current = summary({ forum: true, canEdit: true, tags: [], followState: 'participating' });
    setChat({
      conversation: conversation({ layout: 'forum', forumTags: ['bug', 'question'] }),
      command: vi.fn(async (path: string, body?: any, method?: string) => {
        if (path === '/conversations/chat/messages/m1/thread' && method === 'PATCH') {
          current = summary({
            forum: true,
            canEdit: true,
            tags: body.tags ?? current.tags,
            resolved: body.resolved ?? current.resolved,
            revision: current.revision + 1,
          });
          return { thread: current };
        }
        if (path === '/conversations/chat/messages/m1/thread')
          return { root, messages: [], hasMore: false, thread: current };
        return { conversations: [] };
      }),
    });
    render(<Connect />);
    expect(screen.getByText(/This is a forum: each new message starts a topic/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open thread' }));
    const topic = await screen.findByRole('dialog', { name: 'Topic' });
    const tags = within(topic).getByRole('group', { name: 'Topic tags' });
    fireEvent.click(within(tags).getByRole('button', { name: 'question' }));
    await waitFor(() =>
      expect(within(tags).getByRole('button', { name: 'question' }).getAttribute('aria-pressed')).toBe('true'),
    );
    const patch = fixture.chat.command.mock.calls.find(([, , m]: string[]) => m === 'PATCH');
    expect(patch[1]).toEqual({ expectedRevision: 1, tags: ['question'] });
    fireEvent.click(within(topic).getByRole('button', { name: 'Mark resolved' }));
    await within(topic).findByRole('button', { name: 'Reopen topic' });
    const last = fixture.chat.command.mock.calls.filter(([, , m]: string[]) => m === 'PATCH').at(-1);
    expect(last[1]).toEqual({ expectedRevision: 2, resolved: true });
  });

  it('lists threads with follow and forum filters and opens one', async () => {
    setChat({
      conversation: conversation({ layout: 'forum', forumTags: ['bug'] }),
      command: vi.fn(async (path: string) => {
        if (path.startsWith('/conversations/chat/threads'))
          return {
            threads: [{ ...summary({ forum: true, tags: ['bug'], unread: 4 }), root }],
            cursor: 'next',
            hasMore: path === '/conversations/chat/threads',
            complete: false,
          };
        if (path === '/conversations/chat/messages/m1/thread')
          return { root, messages: [], hasMore: false, thread: summary() };
        return { conversations: [] };
      }),
    });
    render(<Connect />);
    fireEvent.click(screen.getByRole('button', { name: 'Conversation actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Forum topics' }));
    const list = await screen.findByRole('dialog', { name: 'Forum topics' });
    await within(list).findByRole('button', { name: /Open topic by Alex Kumar.*4 unread replies/ });
    // Before the server's thread backfill completes, the list says so.
    expect(within(list).getByText(/Older threads are still being prepared/)).toBeTruthy();
    // A later page with the same root is not listed twice.
    fireEvent.click(within(list).getByRole('button', { name: 'Load more topics' }));
    await waitFor(() => expect(calls('/conversations/chat/threads?cursor=next')).toHaveLength(1));
    expect(within(list).getAllByRole('button', { name: /Open topic by/ })).toHaveLength(1);
    fireEvent.click(within(list).getByRole('button', { name: 'Following' }));
    await waitFor(() =>
      expect(calls('/conversations/chat/threads?filter=following')).toHaveLength(1),
    );
    fireEvent.click(await within(list).findByRole('button', { name: /Open topic by Alex Kumar/ }));
    await screen.findByRole('dialog', { name: 'Topic' });
  });

  it('closes the thread with a notice when its root is removed, showing no reply', async () => {
    let removed = false;
    setChat({
      command: vi.fn(async (path: string) => {
        if (path === '/conversations/chat/messages/m1/thread') {
          if (removed) throw Object.assign(Error('This resource was not found.'), { status: 404 });
          return { root, messages: [reply(2)], hasMore: false, thread: summary() };
        }
        // The root's anchor still shows it, as removed.
        if (path === '/conversations/chat/messages/m1/anchor')
          return { anchor: { messageId: 'm1', conversationId: 'chat', sequence: 1, removed: true, replyToId: '' } };
        return { conversations: [] };
      }),
    });
    const view = render(<Connect />);
    fireEvent.click(screen.getByRole('button', { name: 'Open thread' }));
    const thread = await screen.findByRole('dialog', { name: 'Thread' });
    expect(within(thread).getByText('Reply 2')).toBeTruthy();
    removed = true;
    fixture.chat = {
      ...fixture.chat,
      messages: [{ ...root, removed: true, body: '' }],
      changedSources: { ids: ['m1'], revision: 1 },
    };
    view.rerender(<Connect />);
    const closed = await screen.findByText(/This thread is closed because its first message was removed/);
    expect(closed.getAttribute('role')).toBe('status');
    expect(screen.queryByText('Reply 2')).toBeNull();
  });

  it('tells a thread the reader lost from a removed root and clears the notice on room change', async () => {
    setChat({
      command: vi.fn(async (path: string) => {
        // Outside the reader's history now: the thread and the anchor are 404.
        if (path === '/conversations/chat/messages/m1/thread' || path === '/conversations/chat/messages/m1/anchor')
          throw Object.assign(Error('This resource was not found.'), { status: 404 });
        return { conversations: [] };
      }),
    });
    const view = render(<Connect />);
    fireEvent.click(screen.getByRole('button', { name: 'Open thread' }));
    const notice = await screen.findByRole('dialog', { name: 'Thread unavailable' });
    expect(within(notice).getByText(/This thread is not available to you/).getAttribute('role')).toBe('status');
    expect(screen.queryByText(/first message was removed/)).toBeNull();
    fixture.chat = { ...fixture.chat, selected: 'other', conversation: conversation({ id: 'other' }) };
    view.rerender(<Connect />);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Thread unavailable' })).toBeNull());
  });

  it('shows the latest topic state after a conflicting change', async () => {
    let current = summary({ forum: true, canEdit: true, tags: [] });
    setChat({
      conversation: conversation({ layout: 'forum', forumTags: ['bug'] }),
      command: vi.fn(async (path: string, _body?: unknown, method?: string) => {
        if (path === '/conversations/chat/messages/m1/thread' && method === 'PATCH')
          throw Object.assign(Error('This topic changed. Reload it and try again.'), { status: 409 });
        if (path === '/conversations/chat/messages/m1/thread')
          return { root, messages: [], hasMore: false, thread: current };
        return { conversations: [] };
      }),
    });
    render(<Connect />);
    fireEvent.click(screen.getByRole('button', { name: 'Open thread' }));
    const topic = await screen.findByRole('dialog', { name: 'Topic' });
    // Someone else resolves it meanwhile.
    current = summary({ forum: true, canEdit: true, tags: [], resolved: true, revision: 3 });
    fireEvent.click(within(topic).getByRole('button', { name: 'Mark resolved' }));
    await within(topic).findByRole('button', { name: 'Reopen topic' });
    expect(within(topic).getByRole('alert').textContent).toMatch(/Someone else changed this topic/);
  });

  it('jumps to an old message by loading older pages and focusing the exact row', async () => {
    window.location.hash = '#connect?conversation=chat&message=m5';
    const pages = [[message(5), message(6)], [message(7), message(8)]];
    setChat({
      messages: [message(9), message(10)],
      hasMore: true,
      command: vi.fn(async (path: string) => {
        if (path === '/conversations/chat/messages/m5/anchor')
          return { anchor: { messageId: 'm5', conversationId: 'chat', sequence: 5, removed: false, replyToId: '' } };
        if (path === '/conversations/chat/messages/m5/thread')
          return { root: message(5), messages: [], hasMore: false, thread: summary({ rootId: 'm5', replyCount: 0 }) };
        return { conversations: [] };
      }),
    });
    // A reactive stand-in for the store: loading older history re-renders
    // the page with the new rows, like useCommunication does.
    let refresh = () => {};
    function Harness() {
      const [, setTick] = useState(0);
      refresh = () => setTick((n) => n + 1);
      return <Connect />;
    }
    fixture.chat.loadMore = vi.fn(async () => {
      const page = pages.pop() ?? [];
      fixture.chat = { ...fixture.chat, messages: [...page, ...fixture.chat.messages], hasMore: pages.length > 0 };
      refresh();
    });
    const loadMore = fixture.chat.loadMore;
    render(<Harness />);
    // An unloaded link opens through the scoped thread read first; the
    // reader asks to see it in the conversation.
    const opened = await screen.findByRole('dialog', { name: 'Thread' });
    expect(loadMore).not.toHaveBeenCalled();
    fireEvent.click(within(opened).getByRole('button', { name: 'Show in conversation' }));
    await waitFor(() =>
      expect((document.activeElement as HTMLElement | null)?.dataset.messageId).toBe('m5'),
    );
    // Exactly the two older pages that reach the target were requested.
    expect(loadMore).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/not available/)).toBeNull();
  });

  it('says plainly when a jump target is not available', async () => {
    window.location.hash = '#connect?conversation=chat&message=gone';
    setChat({
      command: vi.fn(async (path: string) => {
        if (path === '/conversations/chat/messages/gone/anchor')
          throw Object.assign(Error('This resource was not found.'), { status: 404 });
        if (path === '/conversations/chat/messages/gone/thread')
          return { root: message(4, { id: 'gone' }), messages: [], hasMore: false };
        return { conversations: [] };
      }),
    });
    render(<Connect />);
    const opened = await screen.findByRole('dialog', { name: 'Thread' });
    fireEvent.click(within(opened).getByRole('button', { name: 'Show in conversation' }));
    expect(await screen.findByText(/This message is not available/)).toBeTruthy();
  });
});
