// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DailyTools from './DailyTools';
import { ApiError } from '../data/api';
import {
  clearRecentSearches,
  recentSearchKey,
  recentSearches,
} from '../../../shared/communication/search';

afterEach(cleanup);
const data = { me: { id: 'me' } } as any;

it('asks for the open room’s own unread summary, even beyond the first 100 rooms', async () => {
  const command = vi.fn(async (path: string) =>
    path === '/communication/attention?conversationIds=room125'
      ? { conversations: [{ conversationId: 'room125', unread: 4 }] }
      : { conversations: [] },
  );
  render(
    <DailyTools conversation="room125" data={data} command={command as any} select={() => {}} />,
  );
  expect(await screen.findByText('4 unread here')).toBeTruthy();
});

it('does not show zero while the unread count is unknown', async () => {
  const command = vi.fn(async () => {
    throw Error('offline');
  });
  render(
    <DailyTools conversation="room125" data={data} command={command as any} select={() => {}} />,
  );
  await waitFor(() => expect(command).toHaveBeenCalled());
  expect(screen.queryByText(/unread here/)).toBeNull();
  // Announced the same way as the conversation list and mobile.
  expect(screen.getByText('Unread count unavailable')).toBeTruthy();
});

// T023: paginated, filtered search with safe highlighted snippets.
const people = [
  { id: 'u-ana', name: 'Ana Lima' },
  { id: 'u-bob', name: 'Bob' },
];
const searchData = { me: { id: 'me' }, company: { id: 'co' }, people } as any;
const hit = (id: string, body: string, extra: Record<string, unknown> = {}) => ({
  id,
  conversationId: 'room-1',
  senderId: 'u-ana',
  sequence: 3,
  revision: 1,
  body,
  mentionIds: [],
  mentionAll: false,
  hasFile: false,
  createdAt: '2026-03-10T10:00:00Z',
  updatedAt: '2026-03-10T10:00:00Z',
  ...extra,
});
const room1 = { id: 'room-1', title: 'Launch', kind: 'channel', public: true, archived: false, joined: true };

function searchServer(pages: Record<string, unknown>) {
  const calls: string[] = [];
  const command = vi.fn(async (path: string) => {
    calls.push(path);
    for (const [prefix, answer] of Object.entries(pages)) {
      if (path.startsWith(prefix)) {
        if (answer instanceof Error) throw answer;
        return answer;
      }
    }
    return { conversations: [] };
  });
  return { calls, command };
}

async function typeAndSearch(text: string) {
  fireEvent.change(screen.getByPlaceholderText(/Words, from:@name/), { target: { value: text } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Search' })));
}

it('searches with resolved filters and renders snippets as text with marked matches, never markup', async () => {
  const api = searchServer({
    '/connect/v2/search/messages': {
      results: [hit('m1', '**Zephyr** plan <img src=x onerror=alert(1)>', { format: 'connect.rich.v1', revision: 2 })],
      rooms: [room1],
    },
  });
  const select = vi.fn();
  const { container } = render(
    <DailyTools conversation="" data={searchData} command={api.command as any} select={select} />,
  );
  await typeAndSearch('zephyr from:@ana has:file on:2026-03-10');
  const request = api.calls.find((c) => c.startsWith('/connect/v2/search/messages'))!;
  const params = new URLSearchParams(request.split('?')[1]);
  expect(params.get('q')).toBe('zephyr');
  expect(params.get('sender')).toBe('u-ana');
  expect(params.get('hasFile')).toBe('true');
  expect(params.get('from')).toBe(new Date(2026, 2, 10).toISOString());
  expect(params.get('to')).toBe(new Date(2026, 2, 11).toISOString());
  const marks = container.querySelectorAll('mark');
  expect([...marks].map((m) => m.textContent)).toEqual(['Zephyr']);
  // The body's markup is neither rendered nor shown as markers.
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('.connect-search-hit p')!.textContent).toBe('Zephyr plan <img src=x onerror=alert(1)>');
  expect(screen.getByText(/Launch · Ana Lima .* · edited/)).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Open message' })));
  expect(select).toHaveBeenCalledWith('room-1', 'm1');
});

it('marks automated messages in search results (T050)', async () => {
  const api = searchServer({
    '/connect/v2/search/messages': {
      results: [hit('m1', 'Zephyr approved', { automation: { workflowId: 'wfl', workflowName: 'Intake bot' } }), hit('m2', 'Zephyr typed')],
      rooms: [room1],
    },
  });
  render(<DailyTools conversation="" data={searchData} command={api.command as any} select={vi.fn()} />);
  await typeAndSearch('zephyr');
  expect(screen.getAllByText(/Ana Lima/)).toHaveLength(2);
  expect(screen.getAllByText(/Ana Lima \(Automated · Intake bot\)/)).toHaveLength(1);
});

it('loads further pages with the signed cursor and starts over when the server asks', async () => {
  const api = searchServer({});
  let call = 0;
  api.command.mockImplementation(async (path: string) => {
    api.calls.push(path);
    if (!path.startsWith('/connect/v2/search/messages')) return { conversations: [] };
    call++;
    if (call === 1) return { results: [hit('m1', 'comet one')], rooms: [room1], nextCursor: 'c2s.a.b' };
    if (call === 2) throw new ApiError('Your replay position is no longer valid.', 409, 'refetch_required', 'access_changed');
    return { results: [hit('m9', 'comet fresh')], rooms: [room1] };
  });
  render(<DailyTools conversation="" data={searchData} command={api.command as any} select={() => {}} />);
  await typeAndSearch('comet');
  expect(screen.getByRole('heading', { name: /Search results: 1 shown, more available message/ })).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Load more' })));
  const searches = api.calls.filter((c) => c.startsWith('/connect/v2/search/messages'));
  expect(new URLSearchParams(searches[1].split('?')[1]).get('cursor')).toBe('c2s.a.b');
  expect(new URLSearchParams(searches[2].split('?')[1]).get('cursor')).toBeNull();
  // The restarted first page replaces the old results.
  expect(screen.queryByText('comet one')).toBeNull();
  expect(screen.getByText('fresh')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
});

it('loads more and refreshes the submitted search, not what the field shows later', async () => {
  vi.useFakeTimers();
  try {
    const api = searchServer({});
    api.command.mockImplementation(async (path: string) => {
      api.calls.push(path);
      if (!path.startsWith('/connect/v2/search/messages')) return { conversations: [] };
      const params = new URLSearchParams(path.split('?')[1]);
      if (params.get('cursor')) return { results: [hit('m2', 'comet two')], rooms: [room1] };
      return { results: [hit('m1', 'comet one')], rooms: [room1], ...(api.calls.length < 3 ? { nextCursor: 'c2s.a.b' } : {}) };
    });
    render(<DailyTools conversation="" data={searchData} command={api.command as any} select={() => {}} />);
    await typeAndSearch('comet');
    // Edit the field and a filter without submitting.
    fireEvent.change(screen.getByPlaceholderText(/Words, from:@name/), { target: { value: 'nebula' } });
    fireEvent.click(screen.getByLabelText('With files'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Load more' })));
    const searches = () => api.calls.filter((c) => c.startsWith('/connect/v2/search/messages')).map((c) => new URLSearchParams(c.split('?')[1]));
    expect(searches()[1].get('q')).toBe('comet');
    expect(searches()[1].get('cursor')).toBe('c2s.a.b');
    expect(searches()[1].get('hasFile')).toBeNull();
    expect(screen.getByText('two')).toBeTruthy();
    // A new submission replaces the submitted search; its refresh repeats it.
    fireEvent.change(screen.getByPlaceholderText(/Words, from:@name/), { target: { value: 'comet' } });
    fireEvent.click(screen.getByLabelText('With files'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Search' })));
    fireEvent.change(screen.getByPlaceholderText(/Words, from:@name/), { target: { value: 'typed but not sent' } });
    fireEvent.click(screen.getByLabelText('With files'));
    await act(async () => {
      vi.advanceTimersByTime(15000);
    });
    const refresh = searches()[searches().length - 1];
    expect(searches().length).toBe(4);
    expect(refresh.get('q')).toBe('comet');
    expect(refresh.get('hasFile')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('refuses an ambiguous or unknown person without sending a request', async () => {
  const api = searchServer({});
  render(<DailyTools conversation="" data={searchData} command={api.command as any} select={() => {}} />);
  await typeAndSearch('budget from:@zed');
  expect(screen.getByRole('alert').textContent).toMatch(/No single person matches “zed”/);
  expect(api.calls.some((c) => c.startsWith('/connect/v2/search/messages'))).toBe(false);
  await typeAndSearch('has:pictures');
  expect(screen.getByRole('alert').textContent).toMatch(/has:file/);
});

it('discovers rooms and opens one; people lead to their messages', async () => {
  const api = searchServer({
    '/connect/v2/search/rooms': {
      rooms: [{ id: 'pub', title: 'launch-news', kind: 'channel', public: true, archived: false, joined: false, topic: 'Rockets' }],
    },
    '/connect/v2/search/people': { people: [{ id: 'u-bob', name: 'Bob', title: 'Engineer' }] },
    '/connect/v2/search/messages': { results: [], rooms: [] },
  });
  const select = vi.fn();
  render(<DailyTools conversation="" data={searchData} command={api.command as any} select={select} />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Rooms' })));
  fireEvent.change(screen.getByPlaceholderText(/Room name/), { target: { value: 'launch' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Search' })));
  expect(screen.getByText(/Public channel · not joined · Rockets/)).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Open room' })));
  expect(select).toHaveBeenCalledWith('pub', '');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'People' })));
  fireEvent.change(screen.getByPlaceholderText(/Name/), { target: { value: 'bo' } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Search' })));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Find their messages' })));
  const request = api.calls.filter((c) => c.startsWith('/connect/v2/search/messages')).pop()!;
  expect(new URLSearchParams(request.split('?')[1]).get('sender')).toBe('u-bob');
});

it('remembers recent searches for this company and user only', async () => {
  clearRecentSearches();
  const api = searchServer({ '/connect/v2/search/messages': { results: [], rooms: [] } });
  render(<DailyTools conversation="" data={searchData} command={api.command as any} select={() => {}} />);
  await typeAndSearch('nebula');
  expect(recentSearches(recentSearchKey({ companyId: 'co', userId: 'me' }))).toEqual(['nebula']);
  expect(recentSearches(recentSearchKey({ companyId: 'other', userId: 'me' }))).toEqual([]);
  clearRecentSearches();
});
