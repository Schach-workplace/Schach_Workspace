// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Connect from './Connect';
import { WorkspaceCallHostProvider } from './WorkspaceCallHost';
import type { Conversation, Message } from './types';

const fixture = vi.hoisted(() => {
  const command = vi.fn();
  return {
    chat: {
      selected: 'dm',
      conversation: {
        id: 'dm',
        kind: 'dm',
        title: 'Direct message',
        peerId: 'alex',
      } as Conversation,
      conversations: [] as Conversation[],
      members: [
        { userId: 'me', role: 'member' },
        { userId: 'alex', role: 'member' },
      ],
      messages: [] as Message[],
      connected: true,
      hasMore: false,
      callRevision: 0,
      privacyEpoch: 0,
      command,
      select: vi.fn(),
      refreshList: vi.fn(),
    },
    watchPresence: vi.fn(() => () => {}),
  };
});

vi.mock('../store', () => ({
  useWorkspace: () => ({
    companyId: 'company',
    session: { user: { id: 'me' } },
    mode: 'api',
    data: {
      company: { id: 'company', timezone: 'UTC' },
      me: { id: 'me', role: 'member', name: 'Me' },
      people: [{ id: 'alex', name: 'Alex Rao', active: true }],
      departments: [],
    },
  }),
}));
vi.mock('./store', () => ({ useCommunication: () => fixture.chat }));
vi.mock('./readiness', () => ({
  useCommunicationReadiness: () => ({ readiness: null, recheck: async () => null }),
}));
vi.mock('./webDevice', () => ({
  useSignedInUserId: () => 'me',
  registerWebDevice: async () => 'test-device',
}));
vi.mock('./MeetingCallRoom', () => ({
  default: ({
    connection,
    onClose,
    renew,
  }: {
    connection: { call: { id: string; kind: string } };
    onClose: (result?: 'ended') => void;
    renew: (id: string, body: unknown) => Promise<unknown>;
  }) => (
    <div role="dialog" aria-label={`${connection.call.kind} room`}>
      <button onClick={() => onClose('ended')}>End test call</button>
      <button
        onClick={() =>
          void renew(connection.call.id, {
            deviceId: 'test-device',
            reservationId: 'rsv',
            cause: 'network_lost',
          })
        }
      >
        Renew test call
      </button>
    </div>
  ),
}));
vi.mock('./realtime', () => ({
  acquireRealtime: () => ({
    release: () => {},
    connection: {
      status: 'open',
      onHint: () => () => {},
      onStatus: () => () => {},
      watchPresence: fixture.watchPresence,
      typing: { onChange: () => () => {}, typists: () => [] },
      presence: {
        onChange: () => () => {},
        get: (id: string) => (id === 'alex' ? { userId: id, status: 'online' } : undefined),
      },
    },
  }),
}));

function message(id: string, sequence: number, time: string, body: string): Message {
  return {
    id,
    sequence,
    body,
    conversationId: 'dm',
    senderId: 'alex',
    revision: 1,
    removed: false,
    replyToId: '',
    clientMessageId: id,
    createdAt: time,
    updatedAt: time,
  };
}

const call = {
  id: 'call',
  kind: 'audio',
  createdBy: 'alex',
  createdAt: '2026-12-15T10:05:00Z',
  state: 'missed',
  version: 2,
};

beforeEach(() => {
  fixture.chat.selected = 'dm';
  fixture.chat.conversation = {
    id: 'dm',
    kind: 'dm',
    title: 'Direct message',
    peerId: 'alex',
  } as Conversation;
  fixture.chat.conversations = [fixture.chat.conversation];
  fixture.chat.messages = [];
  fixture.chat.hasMore = false;
  fixture.chat.callRevision = 0;
  fixture.watchPresence.mockClear();
  fixture.chat.command
    .mockReset()
    .mockImplementation(async (path: string, body?: { kind: string }, method?: string) => {
      if (path.endsWith('/calls') && method === 'GET') return { calls: [call] };
      if (path.endsWith('/calls')) return { id: `new-${body?.kind}` };
      if (path.endsWith('/token')) {
        const kind = path.includes('new-video') ? 'video' : 'audio';
        return {
          token: 'jwt',
          url: 'wss://rtc.test',
          call: { id: `new-${kind}`, kind, state: 'active', version: 1 },
        };
      }
      return {};
    });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}')),
  );
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => ({}) },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  ['Voice call', 'audio'],
  ['Video call', 'video'],
])('starts a %s from the header without opening call tools', async (label, kind) => {
  render(<Connect />);
  const heading = screen.getByRole('heading', { name: 'Alex Rao' }).closest('header')!;
  const header = within(heading);
  expect(header.getByText('Online')).toBeTruthy();
  expect(fixture.watchPresence).toHaveBeenCalledWith(['alex']);
  expect(
    screen.getByRole('button', { name: 'Conversation actions' }).getAttribute('aria-expanded'),
  ).toBe('false');
  expect(screen.getAllByText('Online')).toHaveLength(1);
  fireEvent.click(header.getByRole('button', { name: label }));
  await screen.findByRole('dialog', { name: `${kind} room` });
  expect(fixture.chat.command).toHaveBeenCalledWith('/conversations/dm/calls', {
    kind,
    retryKey: expect.any(String),
  });
});

it.each(['Voice call', 'Video call'])(
  'keeps the live %s mounted when private chat reads are cleared in the background',
  async (label) => {
    const tree = (epoch = 1, connect = true) => (
      <WorkspaceCallHostProvider company="company" userId="me" accessEpoch={epoch}>
        {connect ? <Connect /> : <div>Another workspace view</div>}
      </WorkspaceCallHostProvider>
    );
    const { rerender } = render(tree());
    fireEvent.click(screen.getByRole('button', { name: label }));
    const room = await screen.findByRole('dialog', {
      name: label === 'Voice call' ? 'audio room' : 'video room',
    });
    const originalConversation = fixture.chat.conversation;
    const originalMembers = fixture.chat.members;
    // This is what useCommunication does on visibilitychange: its private
    // snapshot is discarded and ConnectView's privacy key changes.
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    try {
      fixture.chat.conversation = null as unknown as Conversation;
      fixture.chat.conversations = [];
      fixture.chat.members = [];
      act(() => document.dispatchEvent(new Event('visibilitychange')));
      rerender(tree());
      expect(screen.queryByRole('heading', { name: 'Alex Rao' })).toBeNull();
      expect(screen.getByRole('dialog')).toBe(room);
      fireEvent.click(within(room).getByRole('button', { name: 'Renew test call' }));
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/calls/new-'),
        expect.objectContaining({ method: 'POST', credentials: 'include' }),
      );
      expect(fixture.chat.command.mock.calls.some(([path]) => path.endsWith('/renew'))).toBe(false);

      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      fixture.chat.conversation = originalConversation;
      fixture.chat.conversations = [originalConversation];
      fixture.chat.members = originalMembers;
      act(() => document.dispatchEvent(new Event('visibilitychange')));
      rerender(tree());
      expect(screen.getByRole('dialog')).toBe(room);
      expect(
        (screen.getByRole('button', { name: 'Video call' }) as HTMLButtonElement).disabled,
      ).toBe(true);

      // Opening another workspace route is independent of the media session.
      rerender(tree(1, false));
      expect(screen.getByRole('dialog')).toBe(room);
      // A real authority change must still retire the call.
      rerender(tree(2, false));
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      fixture.chat.conversation = originalConversation;
      fixture.chat.conversations = [originalConversation];
      fixture.chat.members = originalMembers;
      delete (document as { visibilityState?: string }).visibilityState;
    }
  },
);

it('interleaves authorized call records with messages and refreshes them in place', async () => {
  const first = message('first', 1, '2026-12-15T10:00:00Z', 'Ready to talk?');
  const second = message('second', 2, '2026-12-15T10:10:00Z', 'Thanks for calling');
  const earlier = { ...call, id: 'earlier', createdAt: '2026-12-14T10:00:00Z' };
  const meetingCall = { ...call, id: 'scheduled-meeting', kind: 'video', meeting: true };
  let history = [{ ...call, state: 'active' }, earlier, meetingCall];
  fixture.chat.messages = [first, second];
  fixture.chat.hasMore = true;
  fixture.chat.command.mockImplementation(async (path: string) =>
    path.endsWith('/calls') ? { calls: history } : {},
  );
  const { rerender } = render(<Connect />);
  const calls = within(screen.getByRole('region', { name: 'Conversation history' }));
  const active = await calls.findByText('Voice call · In progress');
  const list = active.closest('ol')!;
  expect(
    within(list)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual([
    expect.stringContaining(first.body),
    expect.stringContaining('Voice call · In progress'),
    expect.stringContaining(second.body),
  ]);
  expect(calls.queryByText('Voice call · Missed')).toBeNull();
  expect(within(list).getByRole('button', { name: 'Join voice call' })).toBeTruthy();

  const completedCall = {
    ...call,
    kind: 'video',
    state: 'ended',
    answered: true,
    createdBy: 'me',
    connectedAt: '2026-12-15T10:05:30Z',
    endedAt: '2026-12-15T10:07:00Z',
  };
  history = [completedCall, earlier, meetingCall];
  fixture.chat.callRevision++;
  rerender(<Connect />);
  const completed = await calls.findByText('Video call · Completed');
  expect(completed.closest('article')?.textContent).toContain('Outgoing');
  expect(completed.closest('article')?.textContent).toContain('1m 30s');
  expect(calls.queryByText('Voice call · In progress')).toBeNull();
  expect(calls.queryByText('Video call · Missed')).toBeNull();

  fixture.chat.hasMore = false;
  rerender(<Connect />);
  expect(within(list).getAllByRole('listitem')[0].textContent).toContain('Voice call · Missed');
  expect(
    within(list).getByRole('button', { name: /^Call again: Voice call, Missed/ }),
  ).toBeTruthy();
});

it('does not ring the peer when microphone access is denied', async () => {
  const query = vi
    .spyOn(navigator.permissions, 'query')
    .mockResolvedValue({ state: 'denied' } as PermissionStatus);
  try {
    render(<Connect />);
    fireEvent.click(screen.getByRole('button', { name: 'Voice call' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Microphone access is off/);
    expect(
      fixture.chat.command.mock.calls.some(
        ([path, , method]) => path === '/conversations/dm/calls' && method !== 'GET',
      ),
    ).toBe(false);
  } finally {
    query.mockRestore();
  }
});

it('discards an old room’s delayed call history when opening another conversation', async () => {
  let resolveOld!: (rows: { calls: (typeof call)[] }) => void;
  fixture.chat.command.mockImplementation(async (path: string) => {
    if (path === '/conversations/dm/calls')
      return new Promise((resolve) => {
        resolveOld = resolve;
      });
    if (path === '/conversations/other/calls')
      return { calls: [{ ...call, id: 'other', kind: 'video' }] };
    return {};
  });
  const { rerender } = render(<Connect />);
  fixture.chat.selected = 'other';
  fixture.chat.conversation = { id: 'other', kind: 'group', title: 'Other room' } as Conversation;
  rerender(<Connect />);
  await screen.findByText('Video call · Missed');
  await act(async () => resolveOld({ calls: [call] }));
  expect(screen.queryByText('Voice call · Missed')).toBeNull();
  expect(screen.queryByText('Start the conversation')).toBeNull();
});
