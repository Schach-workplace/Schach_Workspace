// @vitest-environment happy-dom
// Connect 2.0 T048 (web): the "Files and boards" header button opens the
// panel, and a board link in a message opens that board when the reader can
// open its room (and shows the denied text otherwise).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import Connect from './Connect';
import { clearAllDrafts } from './drafts';
import { clearBoardReplicas } from '../../../shared/communication/boards';
import { clearChannelFiles, knowledgeLink } from '../../../shared/communication/channelFiles';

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
      company: { timezone: 'UTC' },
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

const member = (userId: string) => ({ userId, role: 'member', active: true, epoch: 1, readSequence: 0, historyFromSequence: 1 });
const message = (id: string, body: string) => ({
  id,
  conversationId: 'chat',
  senderId: 'peer',
  clientMessageId: 'c-' + id,
  body,
  replyToId: '',
  sequence: Number(id.slice(1)),
  revision: 1,
  removed: false,
  createdAt: '2026-05-01T10:00:00Z',
  updatedAt: '',
});

beforeEach(() => {
  window.history.replaceState(null, '', '#connect');
  const origin = window.location.origin;
  const room = { id: 'chat', title: 'Site', kind: 'group', public: false, archived: false, forwarding: 'deny', version: 1 };
  fixture.chat = {
    selected: 'chat',
    conversation: room,
    conversations: [room],
    connected: true,
    members: [member('me'), member('peer')],
    messages: [
      message('m1', 'Plan: ' + knowledgeLink(origin, 'company', { kind: 'board', conversationId: 'chat', boardId: 'brd_1' })),
      message('m2', 'Elsewhere: ' + knowledgeLink(origin, 'company', { kind: 'board', conversationId: 'hidden', boardId: 'brd_9' })),
    ],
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
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = String(url).replace(/^.*\/api\/companies\/company/, '');
      let status = 404;
      let body: unknown = { error: { code: 'not_found', message: 'Not found.' } };
      if (path.startsWith('/conversations/chat/files?')) [status, body] = [200, { files: [] }];
      if (path === '/conversations/chat/boards')
        [status, body] = [200, {
          boards: [{ id: 'brd_1', conversationId: 'chat', kind: 'board', title: 'Launch board', revision: 0, elementCount: 0 }],
          permissions: { edit: false, export: false },
        }];
      if (path === '/conversations/chat/boards/brd_1')
        [status, body] = [
          200,
          {
            board: { id: 'brd_1', conversationId: 'chat', kind: 'board', title: 'Launch board', revision: 0, elementCount: 0 },
            revision: 0,
            elements: [],
            permissions: { edit: false, export: false },
          },
        ];
      return { ok: status === 200, status, json: async () => body } as Response;
    }),
  );
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '#connect');
  clearAllDrafts();
  clearBoardReplicas();
  clearChannelFiles();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('opens the files and boards panel from the conversation header', async () => {
  render(<Connect />);
  fireEvent.click(await screen.findByRole('button', { name: 'Conversation actions' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Files and boards' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('tab', { name: 'Files' }).getAttribute('aria-selected')).toBe('true');
  expect(await within(dialog).findByText('No files have been shared here yet.')).toBeTruthy();
  expect(within(dialog).getByRole('tab', { name: 'Boards & notes' })).toBeTruthy();
});

it('opens a linked board of this room and denies one of a room the reader cannot open', async () => {
  render(<Connect />);
  const cards = await screen.findAllByRole('group', { name: 'Linked board' });
  expect(cards).toHaveLength(2);
  expect(within(cards[1]).getByText("You don't have access to this board, or it is no longer available.")).toBeTruthy();
  fireEvent.click(within(cards[0]).getByRole('button', { name: 'Open board' }));
  const board = await screen.findByRole('region', { name: 'Board workspace' });
  expect(await within(board).findByRole('heading', { name: 'Launch board' })).toBeTruthy();
  expect(within(board).getByText('Read-only: you can view this board but not change it.')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(window.location.hash).toContain('board=brd_1');
  fireEvent.click(within(board).getByRole('button', { name: 'Back to chat' }));
  expect(await screen.findByRole('heading', { name: 'Site' })).toBeTruthy();
  expect(window.location.hash).toBe('#connect?conversation=chat');
});

it('opens a whiteboard from the conversation library in the same workspace route', async () => {
  render(<Connect />);
  fireEvent.click(await screen.findByRole('button', { name: 'Conversation actions' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Files and boards' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('tab', { name: 'Boards & notes' }));
  fireEvent.click(await within(dialog).findByRole('button', { name: 'Open Launch board' }));
  const board = await screen.findByRole('region', { name: 'Board workspace' });
  expect(await within(board).findByRole('heading', { name: 'Launch board' })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});
