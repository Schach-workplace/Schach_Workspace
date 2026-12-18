// @vitest-environment happy-dom
// T036: meetings appear in the existing Calendar view (not a parallel one).
import { render, screen, waitFor, cleanup, within, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { CalendarPage } from './CalendarWorkload';
import sample from '../data/sample.json';
const s = vi.hoisted(() => ({ w: {} as any, urls: [] as string[] }));
vi.mock('../store', () => ({ useWorkspace: () => s.w }));
vi.mock('../components/PlanningView', () => ({ default: () => null }));

beforeEach(() => {
  s.urls = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-11T06:00:00Z'));
  s.w = {
    mode: 'api',
    companyId: 'c',
    session: { user: { id: 'u' } },
    data: {
      ...sample.workspaces[0],
      readBasis: 'same',
      company: { ...sample.workspaces[0].company, timezone: 'Asia/Kolkata' },
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const path = new URL(String(url), 'http://localhost');
      s.urls.push(path.pathname + path.search);
      if (path.pathname.endsWith('/meetings'))
        return new Response(
          JSON.stringify({
            timeZone: path.searchParams.get('timeZone'),
            complete: true,
            occurrences: [
              {
                id: 'occ-1',
                meetingId: 'meet-1',
                conversationId: 'room-1',
                recurrenceLocal: '2026-10-11T15:30',
                localStart: '2026-10-11T15:30',
                timeZone: 'Asia/Kolkata',
                startAt: '2026-10-11T10:00:00Z',
                endAt: '2026-10-11T10:30:00Z',
                resolution: 'exact',
                state: 'scheduled',
                overridden: false,
                version: 1,
                sequence: 0,
                response: 'needs_action',
                viewerLocalStart: '2026-10-11T15:30',
                viewerLocalEnd: '2026-10-11T16:00',
                title: 'Team sync',
                organizerId: 'u',
                kind: 'one_time',
                recurring: false,
                meetingVersion: 1,
                meetingState: 'scheduled',
                canManage: true,
              },
            ],
          }),
          { status: 200 },
        );
      return new Response(JSON.stringify({ tasks: [], complete: true, timezone: 'Asia/Kolkata', readBasis: 'current' }), {
        status: 200,
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CalendarPage onTask={() => {}} />
    </QueryClientProvider>,
  );

it('shows the caller meetings in the day cell and the agenda, in the viewer zone, with a schedule action', async () => {
  mount();
  const agenda = await screen.findByRole('list', { name: 'Meetings' });
  expect(within(agenda).getByRole('heading', { name: 'Team sync' })).toBeTruthy();
  expect(screen.getByRole('button', { name: /15:30 Team sync/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Schedule meeting' })).toBeTruthy();
  const options = within(agenda).getByRole('button', { name: 'Meeting options' });
  expect(options.getAttribute('aria-expanded')).toBe('false');
  expect(within(agenda).queryByRole('button', { name: 'Edit meeting' })).toBeNull();
  fireEvent.click(options);
  expect(options.getAttribute('aria-expanded')).toBe('true');
  expect(within(agenda).getByRole('heading', { name: 'Your response' })).toBeTruthy();
  expect(within(agenda).getByRole('heading', { name: 'Meeting tools' })).toBeTruthy();
  expect(within(agenda).getByRole('group', { name: 'Respond to invitation' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Add to calendar (.ics)' }).getAttribute('href')).toContain(
    '/api/companies/c/meetings/meet-1/ics',
  );
  const read = s.urls.find((u) => u.startsWith('/api/companies/c/meetings?'));
  expect(read).toMatch(/from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}&timeZone=/);
  fireEvent.click(options);
  expect(within(agenda).queryByRole('heading', { name: 'Your response' })).toBeNull();
});

it('does not read meetings in demo mode', async () => {
  s.w = { ...s.w, mode: 'demo' };
  mount();
  await waitFor(() => expect(screen.getByText(/Deadlines in/)).toBeTruthy());
  expect(s.urls.some((u) => u.includes('/meetings'))).toBe(false);
  expect(screen.queryByRole('button', { name: 'Schedule meeting' })).toBeNull();
});

it('previews four meetings and opens the complete day agenda from the overflow', async () => {
  const fetchCalendar = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (url, options) => {
    const response = await fetchCalendar(url, options);
    if (!new URL(String(url), 'http://localhost').pathname.endsWith('/meetings')) return response;
    const calendar = await response.json();
    const [meeting] = calendar.occurrences;
    return Response.json({
      ...calendar,
      occurrences: Array.from({ length: 6 }, (_, index) => ({
        ...meeting,
        id: `occ-${index + 1}`,
        meetingId: `meet-${index + 1}`,
        title: `Meeting ${index + 1}`,
      })),
    });
  });
  mount();
  const more = await screen.findByRole('button', { name: '+2 more meetings' });
  const day = within(more.closest('.calendar-day') as HTMLElement);
  expect(day.getByRole('button', { name: /Sunday.*6 meetings/ })).toBeTruthy();
  expect(day.getAllByRole('button', { name: /15:30 Meeting/ })).toHaveLength(4);
  fireEvent.click(more);
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: /Sunday.*11 October/ }));
  const agenda = await screen.findByRole('list', { name: 'Meetings' });
  expect(within(agenda).getAllByRole('heading', { name: /^Meeting \d$/ })).toHaveLength(6);
});
