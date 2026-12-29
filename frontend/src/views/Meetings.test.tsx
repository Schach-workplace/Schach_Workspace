// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import sample from '../data/sample.json';
import { MeetingsPage } from './Meetings';

const s = vi.hoisted(() => ({ w: {} as any, urls: [] as string[], failing: false }));
vi.mock('../store', () => ({ useWorkspace: () => s.w }));

const occurrence = (id: string, title: string, start: string, end: string) => ({
  id, meetingId: `meet-${id}`, conversationId: 'room-1', recurrenceLocal: '2026-10-11T15:30', localStart: '2026-10-11T15:30',
  timeZone: 'Asia/Kolkata', startAt: start, endAt: end, resolution: 'exact', state: 'scheduled', overridden: false, version: 1,
  sequence: 0, response: 'needs_action', viewerLocalStart: '2026-10-11T15:30', viewerLocalEnd: '2026-10-11T16:00', title,
  organizerId: 'u', kind: 'one_time', recurring: false, meetingVersion: 1, meetingState: 'scheduled', canManage: true,
});
const later = occurrence('1', 'Slab pour', '2026-10-11T10:00:00Z', '2026-10-11T10:30:00Z');
const over = occurrence('2', 'Crane check', '2026-10-09T10:00:00Z', '2026-10-09T10:30:00Z');

const answer = (role = 'member') => {
  const data = sample.workspaces[0] as any;
  s.w = {
    mode: 'api', companyId: 'c', session: { user: { id: 'u' } },
    data: { ...data, company: { ...data.company, timezone: 'Asia/Kolkata' }, me: { ...data.me, role } },
  };
};
beforeEach(() => {
  s.urls = [];
  s.failing = false;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-11T06:00:00Z'));
  answer();
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const { pathname, searchParams } = new URL(String(url), 'http://localhost');
    if (!pathname.endsWith('/meetings')) return new Response('{}', { status: 404 });
    s.urls.push(`${searchParams.get('from')} ${searchParams.get('to')}`);
    if (s.failing) return new Response(JSON.stringify({ error: { code: 'internal', message: 'Something went wrong.' } }), { status: 500 });
    const from = Date.parse(`${searchParams.get('from')}T00:00:00Z`) - 864e5;
    const to = Date.parse(`${searchParams.get('to')}T00:00:00Z`) + 864e5;
    const occurrences = [later, over].filter(({ startAt }) => Date.parse(startAt) >= from && Date.parse(startAt) <= to);
    return new Response(JSON.stringify({ timeZone: searchParams.get('timeZone'), complete: true, occurrences }), { status: 200 });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('shows what comes up, and what is over under Past', async () => {
  render(<MeetingsPage />);
  expect(await screen.findByRole('heading', { name: 'Slab pour' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Crane check' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Past' }));
  expect(await screen.findByRole('heading', { name: 'Crane check' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Slab pour' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Past' }).getAttribute('aria-pressed')).toBe('true');
});

it('finds a meeting by a word, and the way back when nothing fits', async () => {
  render(<MeetingsPage />);
  await screen.findByRole('heading', { name: 'Slab pour' });
  const search = screen.getByRole('searchbox', { name: 'Find a meeting' });
  fireEvent.change(search, { target: { value: 'slab' } });
  expect(screen.getByRole('heading', { name: 'Slab pour' })).toBeTruthy();
  fireEvent.change(search, { target: { value: 'zebra' } });
  expect(screen.getByRole('heading', { name: 'No meeting found' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(screen.getByRole('heading', { name: 'Slab pour' })).toBeTruthy();
});

it('says that the meetings did not load, and tries again', async () => {
  s.failing = true;
  render(<MeetingsPage />);
  const again = await screen.findByRole('button', { name: 'Try again' });
  s.failing = false;
  fireEvent.click(again);
  expect(await screen.findByRole('heading', { name: 'Slab pour' })).toBeTruthy();
});

it('lets everybody plan a meeting, but not a viewer', async () => {
  const { unmount } = render(<MeetingsPage />);
  expect(screen.getByRole('button', { name: 'Start now' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'New meeting' }));
  const form = await screen.findByRole('dialog', { name: 'New meeting' });
  expect(within(form).getByRole('button', { name: 'Schedule meeting' })).toBeTruthy();
  unmount();
  answer('viewer');
  render(<MeetingsPage />);
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Slab pour' })).toBeTruthy());
  expect(screen.queryByRole('button', { name: 'New meeting' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Start now' })).toBeNull();
});
