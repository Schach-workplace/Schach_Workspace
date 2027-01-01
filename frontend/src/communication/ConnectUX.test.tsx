// @vitest-environment happy-dom
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Connect from './Connect';
import { clearAllDrafts, writeHistoryPosition } from './drafts';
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
        { id: 'inactive', name: 'Inactive Person', active: false },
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
describe('Connect everyday flows', () => {
  it('shows the newest messages when reopening a conversation with an old saved scroll position', () => {
    writeHistoryPosition(
      {
        serverOrigin: window.location.origin,
        companyId: 'company',
        userId: 'me',
        conversationId: 'chat',
      },
      { anchorId: 'msg', offset: -20, atBottom: false },
    );
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1000);
    const { rerender, container } = render(<Connect />);
    const conversation = { id: 'chat', title: 'Site', kind: 'group' };
    fixture.chat = {
      ...fixture.chat,
      selected: conversation.id,
      conversation,
      messages: [message, { ...message, id: 'latest', sequence: 2, body: 'Latest site update' }],
    };
    rerender(<Connect />);
    expect(container.querySelector('.connect-history')?.scrollTop).toBe(1000);
    expect(screen.getByText('Latest site update')).toBeTruthy();
  });
  it('shows an attachment whose stored bytes are missing as unavailable instead of a download link', () => {
    const conversation = { id: 'chat', title: 'Site', kind: 'group' };
    fixture.chat = {
      ...fixture.chat,
      selected: conversation.id,
      conversation,
      conversations: [conversation],
      messages: [{ ...message, body: '', mediaIds: ['lost'], unavailableMediaIds: ['lost'] }],
    };
    render(<Connect />);
    expect(screen.getByLabelText('Attachment unavailable on the server').textContent).toContain('File unavailable');
    expect(screen.queryByText('Download attachment')).toBeNull();
  });
  it('names a private peer outside the People projection in the list, header, and incoming message', () => {
    const conversation = {
      id: 'chat',
      title: 'Direct message',
      kind: 'dm',
      peerId: 'out-of-scope-peer',
      peerName: 'Mira Sen',
    };
    fixture.chat = {
      ...fixture.chat,
      selected: conversation.id,
      conversation,
      conversations: [conversation],
      messages: [{ ...message, senderId: conversation.peerId }],
    };
    render(<Connect />);
    expect(screen.getByRole('button', { name: /^Mira Sen/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Mira Sen' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'More actions for message from Mira Sen' }),
    ).toBeTruthy();
  });
  it('opens a person’s existing DM without asking for a conversation name', async () => {
    fixture.chat.command.mockImplementation(async (path: string) =>
      path === '/conversations' ? { id: 'existing-on-second-page' } : { conversations: [] },
    );
    render(
      <StrictMode>
        <Connect />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    const dialog = screen.getByRole('dialog', { name: 'New conversation' });
    expect(within(dialog).queryByLabelText('Conversation name')).toBeNull();
    expect(within(dialog).queryByText('Inactive Person')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Alex Kumar' }));
    await waitFor(() =>
      expect(fixture.chat.select).toHaveBeenCalledWith('existing-on-second-page'),
    );
    expect(fixture.chat.command).toHaveBeenCalledWith('/conversations', {
      kind: 'dm',
      participantIds: ['peer'],
      public: false,
    });
  });
  it('makes a group from the same page, and goes back to the people', async () => {
    fixture.chat.command.mockImplementation(async (path: string) =>
      path === '/conversations' ? { id: 'new-group' } : { conversations: [] },
    );
    render(<Connect />);
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    fireEvent.click(screen.getByRole('button', { name: 'New group' }));
    expect(screen.getByRole('dialog', { name: 'New group' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to people' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'New conversation' })).getByRole('button', { name: 'New group' }),
    );
    fireEvent.change(screen.getByLabelText('Conversation name'), { target: { value: 'Site team' } });
    fireEvent.click(screen.getByText('Alex Kumar'));
    fireEvent.click(screen.getByRole('button', { name: 'Create conversation' }));
    await waitFor(() => expect(fixture.chat.select).toHaveBeenCalledWith('new-group'));
    expect(fixture.chat.command).toHaveBeenCalledWith('/conversations', {
      kind: 'group',
      title: 'Site team',
      participantIds: ['peer'],
      public: false,
    });
  });
  it('keeps the person picker open on a failed DM request and allows retrying the same person', async () => {
    let attempts = 0;
    fixture.chat.command.mockImplementation(async (path: string) => {
      if (path !== '/conversations') return { conversations: [] };
      if (++attempts === 1) throw Error('Response lost');
      return { id: 'existing' };
    });
    render(<Connect />);
    fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
    fireEvent.click(screen.getByRole('button', { name: 'Alex Kumar' }));
    await screen.findByRole('alert');
    expect(fixture.chat.select).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Alex Kumar' }).hasAttribute('disabled')).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Alex Kumar' }));
    await waitFor(() => expect(fixture.chat.select).toHaveBeenCalledWith('existing'));
    const calls = fixture.chat.command.mock.calls.filter(
      ([path]: string[]) => path === '/conversations',
    );
    expect(calls[0]).toEqual(calls[1]);
  });
  it('replies inside the open thread with the root message id', async () => {
    fixture.chat = {
      ...fixture.chat,
      selected: 'chat',
      conversation: {
        id: 'chat',
        title: 'Site',
        kind: 'group',
        public: false,
        archived: false,
        forwarding: 'deny',
        version: 1,
      },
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
      command: vi.fn(async (path: string) =>
        path.endsWith('/thread')
          ? {
              root: message,
              messages: [
                { ...message, id: 'peer-reply', body: 'Reply from Alex' },
                { ...message, id: 'own-reply', senderId: 'me', body: 'My earlier reply' },
              ],
            }
          : path.endsWith('/messages')
            ? { message }
            : { conversations: [] },
      ),
    };
    render(<Connect />);
    fireEvent.click(screen.getByRole('button', { name: 'Open thread' }));
    const thread = await screen.findByRole('dialog', { name: 'Thread' });
    expect(within(thread).getByText('Reply from Alex').closest('article')?.className).toBe('');
    expect(within(thread).getByText('My earlier reply').closest('article')?.className).toBe(
      'connect-thread-own',
    );
    fireEvent.change(within(thread).getByLabelText('Message'), {
      target: { value: 'I can attend' },
    });
    fireEvent.click(within(thread).getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(fixture.chat.command).toHaveBeenCalledWith(
        '/conversations/chat/messages',
        expect.objectContaining({ body: 'I can attend', replyToId: 'msg' }),
      ),
    );
  });
  it('acknowledges the current visible message page and refreshes attention', async () => {
    const conversation = {
      id: 'chat',
      title: 'Site',
      kind: 'group',
      public: false,
      archived: false,
      forwarding: 'deny',
      version: 1,
    };
    let read = false;
    fixture.chat = {
      ...fixture.chat,
      selected: 'chat',
      conversation,
      conversations: [conversation],
      connected: true,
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
        if (path.endsWith('/read')) {
          read = true;
          return {};
        }
        return { conversations: [{ conversationId: 'chat', unread: read ? 0 : 1 }] };
      }),
    };
    render(<Connect />);
    await waitFor(() =>
      expect(fixture.chat.command).toHaveBeenCalledWith('/conversations/chat/read', {
        sequence: 1,
      }),
    );
    await waitFor(() => expect(screen.queryByLabelText('1 unread messages')).toBeNull());
  });
});
