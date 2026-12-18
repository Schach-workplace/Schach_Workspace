// @vitest-environment happy-dom
// T019: spaces, categories, favorites, collapsible navigation, channel types
// and announcement posting on the web client.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Connect from './Connect';
import { clearAllDrafts } from './drafts';
import { clearNavCache } from '../../../shared/communication/spaces';
const fixture = vi.hoisted(() => ({ chat: {} as any, role: 'member' }));
vi.mock('../store', () => ({
  useWorkspace: () => ({
    companyId: 'company',
    session: { user: { id: 'me' } },
    mode: 'api',
    refresh: vi.fn(),
    data: {
      me: { id: 'me', name: 'Me', role: fixture.role },
      people: [
        { id: 'me', name: 'Me', active: true },
        { id: 'peer', name: 'Alex Kumar', active: true },
      ],
      departments: [],
      projects: [],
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

const nav = {
  spaces: [
    { id: 's-apollo', name: 'Apollo', kind: 'project', position: 1, version: 1, canManage: true, canCreateChannel: true, role: 'manager' },
  ],
  categories: [
    { id: 'c-delivery', spaceId: 's-apollo', name: 'Delivery', position: 2, version: 1 },
    { id: 'c-planning', spaceId: 's-apollo', name: 'Planning', position: 1, version: 1 },
  ],
  favorites: ['dm'],
  collapsed: [] as string[],
  canCreateSpace: true,
};
const base = { public: true, archived: false, forwarding: 'deny', version: 1, createdBy: 'me', createdAt: '2026-12-01T00:00:00Z', companyId: 'company' };
const rooms = [
  { ...base, id: 'general', title: 'general', kind: 'channel', spaceId: 's-apollo', categoryId: 'c-delivery', topic: 'Daily coordination' },
  { ...base, id: 'news', title: 'news', kind: 'channel', spaceId: 's-apollo', categoryId: 'c-planning', postingPolicy: 'announcement' },
  { ...base, id: 'random', title: 'random', kind: 'channel' },
  { ...base, id: 'dm', title: 'Direct message', kind: 'dm', public: false, peerId: 'peer', peerName: 'Alex Kumar' },
];

function respond(path: string) {
  if (path === '/connect/v2/nav') return { ...nav, collapsed: [...nav.collapsed] };
  if (path === '/conversations') return { id: 'created' };
  return { conversations: [] };
}

beforeEach(() => {
  clearNavCache();
  fixture.role = 'member';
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
    refresh: vi.fn(),
    refreshList: vi.fn(async () => {}),
    command: vi.fn(async (path: string) => respond(path)),
  };
});
afterEach(() => {
  cleanup();
  clearAllDrafts();
  vi.restoreAllMocks();
});

const sectionOrder = () =>
  [...document.querySelectorAll('.connect-nav-toggle .connect-nav-title')].map((e) => e.textContent);
const roomOrder = () =>
  [...document.querySelectorAll('.connect-conversation strong')].map((e) => e.textContent);

describe('Connect spaces and navigation (T019)', () => {
  it('groups rooms into favorites, spaces, categories and channels in the shared order', async () => {
    render(<Connect />);
    await waitFor(() => expect(sectionOrder()).toContain('Apollo'));
    expect(sectionOrder()).toEqual(['Favorites', 'Apollo', 'Planning', 'Delivery', 'Channels']);
    expect(roomOrder()).toEqual(['Alex Kumar', 'news', 'general', 'random']);
    expect(screen.getByText('Daily coordination')).toBeTruthy();
    expect(screen.getByText('Announcement channel')).toBeTruthy();
  });

  it('collapses a section locally and stores it on the server', async () => {
    render(<Connect />);
    const toggle = await screen.findByRole('button', { name: /^Delivery/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    await waitFor(() => expect(roomOrder()).not.toContain('general'));
    expect(fixture.chat.command).toHaveBeenCalledWith(
      '/connect/v2/nav/sections',
      { key: 'category:c-delivery', collapsed: true },
      'PUT',
    );
  });

  it('expands everything while filtering so matches stay visible', async () => {
    nav.collapsed = ['space:s-apollo'];
    try {
      render(<Connect />);
      await waitFor(() => expect(sectionOrder()).toContain('Apollo'));
      expect(roomOrder()).not.toContain('general');
      fireEvent.change(screen.getByLabelText('Filter conversations'), { target: { value: 'gen' } });
      expect(roomOrder()).toEqual(['general']);
    } finally {
      nav.collapsed = [];
    }
  });

  it('toggles a favorite through the room preferences endpoint', async () => {
    fixture.chat = { ...fixture.chat, selected: 'random', conversation: rooms[2] };
    render(<Connect />);
    fireEvent.click(await screen.findByRole('button', { name: 'Conversation actions' }));
    const star = await screen.findByRole('button', { name: 'Add to favorites' });
    fireEvent.click(star);
    await waitFor(() =>
      expect(fixture.chat.command).toHaveBeenCalledWith(
        '/conversations/random/preferences',
        { favorite: true },
        'PATCH',
      ),
    );
  });

  it('shows a read-only notice instead of the composer in an announcement channel', async () => {
    const news = { ...rooms[1], permissions: { post: false, manage: false, editDetails: false, setPostingPolicy: false } };
    fixture.chat = { ...fixture.chat, selected: 'news', conversation: news };
    render(<Connect />);
    expect(
      screen.getByText('This is an announcement channel. Only its owner and moderators post here.'),
    ).toBeTruthy();
    expect(screen.getAllByText('Announcement channel').length).toBeGreaterThan(0);
  });

  it('creates an announcement channel inside the space and category it was started from', async () => {
    render(<Connect />);
    fireEvent.click(await screen.findByRole('button', { name: 'New channel in Planning' }));
    const dialog = screen.getByRole('dialog', { name: 'New conversation' });
    fireEvent.change(within(dialog).getByLabelText('Conversation name'), { target: { value: 'launch' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Announcement channel' }));
    fireEvent.change(within(dialog).getByLabelText(/Topic/), { target: { value: 'Launch news' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create announcement channel' }));
    await waitFor(() =>
      expect(fixture.chat.command).toHaveBeenCalledWith('/conversations', {
        kind: 'channel',
        title: 'launch',
        participantIds: [],
        public: true,
        postingPolicy: 'announcement',
        spaceId: 's-apollo',
        categoryId: 'c-planning',
        topic: 'Launch news',
      }),
    );
  });

  it('offers space creation and management only when the server allows it', async () => {
    const { unmount } = render(<Connect />);
    const newSpace = await screen.findByRole('button', { name: 'New space' });
    const newConversation = screen.getByRole('button', { name: 'New conversation' });
    expect(newSpace.closest('header')).toBeTruthy();
    expect(newSpace.closest('header')).toBe(newConversation.closest('header'));
    expect(screen.getByRole('button', { name: 'Manage space Apollo' })).toBeTruthy();
    unmount();
    clearNavCache();
    fixture.chat.command = vi.fn(async (path: string) =>
      path === '/connect/v2/nav'
        ? {
            ...nav,
            canCreateSpace: false,
            spaces: [{ ...nav.spaces[0], canManage: false, canCreateChannel: false, role: '' }],
          }
        : respond(path),
    );
    render(<Connect />);
    await waitFor(() => expect(sectionOrder()).toContain('Apollo'));
    expect(screen.queryByRole('button', { name: /New space/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Manage space Apollo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New channel in Planning' })).toBeNull();
  });

  it('keeps every room listed when the navigation snapshot cannot be loaded', async () => {
    fixture.chat.command = vi.fn(async (path: string) => {
      if (path === '/connect/v2/nav') throw new Error('offline');
      return respond(path);
    });
    render(<Connect />);
    await waitFor(() => expect(fixture.chat.command).toHaveBeenCalledWith('/connect/v2/nav', undefined, 'GET'));
    expect(sectionOrder()).toEqual(['Channels', 'Direct messages']);
    expect(roomOrder()).toEqual(['general', 'news', 'random', 'Alex Kumar']);
  });

  const navCalls = () =>
    fixture.chat.command.mock.calls.filter((c: unknown[]) => c[0] === '/connect/v2/nav').length;

  it('reloads the snapshot on focus and visibility, at most once per throttle window', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    render(<Connect />);
    await waitFor(() => expect(navCalls()).toBe(1));
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(navCalls()).toBe(1);
    now += 16_000;
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(navCalls()).toBe(2));
    window.dispatchEvent(new Event('focus'));
    expect(navCalls()).toBe(2);
    now += 16_000;
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(navCalls()).toBe(3));
  });

  it('reloads once when a room points to a space or category the snapshot lacks', async () => {
    const zeta = { id: 's-zeta', name: 'Zeta', kind: 'department', position: 9, version: 1, canManage: false, canCreateChannel: false, role: '' };
    fixture.chat.conversations = [...rooms, { ...base, id: 'ops', title: 'ops', kind: 'channel', spaceId: 's-zeta' }];
    let served = 0;
    fixture.chat.command = vi.fn(async (path: string) => {
      if (path !== '/connect/v2/nav') return respond(path);
      served++;
      return served === 1 ? { ...nav } : { ...nav, spaces: [...nav.spaces, zeta] };
    });
    render(<Connect />);
    await waitFor(() => expect(sectionOrder()).toContain('Zeta'));
    expect(navCalls()).toBe(2);
    expect(roomOrder()).toContain('ops');
    await new Promise((r) => setTimeout(r, 20));
    expect(navCalls()).toBe(2);
  });

  it('lists favorites that are not on the first page of the room list', async () => {
    const far = { ...base, id: 'far', title: 'far-away', kind: 'channel' };
    fixture.chat.command = vi.fn(async (path: string) =>
      path === '/connect/v2/nav' ? { ...nav, favorites: ['dm', 'far'], favoriteRooms: [far] } : respond(path),
    );
    render(<Connect />);
    await waitFor(() => expect(roomOrder()).toContain('far-away'));
    expect(roomOrder().slice(0, 2).sort()).toEqual(['Alex Kumar', 'far-away']);
  });
});
