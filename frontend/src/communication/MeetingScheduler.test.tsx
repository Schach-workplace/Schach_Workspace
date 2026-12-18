// @vitest-environment happy-dom
// Connect 2.0 T036 on web: the meetings agenda in the Calendar view.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { MeetingOccurrence } from '../../../shared/communication/meetings';

const api = vi.hoisted(() => ({
  calls: [] as { path: string; method?: string; body?: unknown }[],
  fail: '' as string,
}));
vi.mock('./webDevice', () => ({ registerWebDevice: async () => 'test-device' }));
vi.mock('./realtime', () => ({ acquireRealtime: () => null }));
vi.mock('./MeetingCallRoom', () => ({
  default: ({ name, connection }: { name: string; connection: { call: { id: string } } }) => (
    <div role="dialog" aria-label={`Video call · ${name}`}>{connection.call.id}</div>
  ),
}));
vi.mock('../data/api', () => {
  class ApiError extends Error {
    constructor(
      message: string,
      public status: number,
      public code?: string,
    ) {
      super(message);
    }
  }
  return {
    ApiError,
    request: vi.fn(async (path: string, options: { method?: string; body?: unknown } = {}) => {
      api.calls.push({ path, method: options.method, body: options.body });
      if (api.fail && path.endsWith(api.fail)) throw new ApiError('stale', 409, 'version_conflict');
      if (path.includes('/meetings?'))
        return {
          from: '2027-03-01',
          to: '2027-03-31',
          timeZone: 'America/New_York',
          occurrences: [occurrence()],
        };
      if (path.endsWith('/start')) return { callId: 'call-1', occurrenceId: 'occ-1' };
      if (path.endsWith('/token')) return { token: 'grant', url: 'wss://rtc.test', call: { id: 'call-1', kind: 'video' } };
      if (/\/meetings\/meet-1(\?|$)/.test(path) && !options.method) return meetingDetail();
      if (path === '/companies/company-1/conversations/room-1')
        return { members: [{ userId: 'owner', active: true }, { userId: 'alice', displayName: 'Alice', active: true }, { userId: 'peer', displayName: 'Peer', active: true }, { userId: 'gone', displayName: 'Gone', active: false }] };
      // T038: the lobby view and the join request (an invitee enters directly).
      if (path.includes('/lobby'))
        return {
          lobby: { occurrenceId: 'occ-1', locked: false, lobbyMode: 'guests', capacity: 100, seatsTaken: 0, version: 0, canManage: false },
          you: { state: path.endsWith('/lobby/join') ? 'admitted' : 'none', canRequest: true },
          entries: [],
          pollAfterMs: 3000,
        };
      return {};
    }),
  };
});

import { MeetingAgenda, MeetingReminderDialog, meetingsByDay, useMeetingCalendar } from './MeetingScheduler';

const detail = vi.hoisted(() => ({ occurrences: [] as unknown[], extra: {} as Record<string, unknown> }));
function meetingDetail() {
  return {
    id: 'meet-1',
    conversationId: 'room-1',
    organizerId: 'owner',
    title: 'Weekly sync',
    description: '',
    kind: 'recurring',
    timeZone: 'Asia/Kolkata',
    localStart: '2027-03-03T19:30',
    durationMinutes: 30,
    rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=WE;WKST=MO;COUNT=4',
    recurrence: { frequency: 'weekly', interval: 1, byDay: ['WE'], count: 4 },
    reminderMinutes: 10,
    state: 'scheduled',
    version: 4,
    sequence: 2,
    invitees: [
      { userId: 'owner', role: 'organizer', response: 'accepted' },
      { userId: 'alice', role: 'attendee', response: 'needs_action' },
    ],
    occurrences: detail.occurrences,
    invited: true,
    canManage: true,
    canJoin: true,
    ...detail.extra,
  };
}

function occurrence(over: Partial<MeetingOccurrence> = {}): MeetingOccurrence {
  return {
    id: 'occ-1',
    meetingId: 'meet-1',
    conversationId: 'room-1',
    recurrenceLocal: '2027-03-17T19:30',
    localStart: '2027-03-17T19:30',
    timeZone: 'Asia/Kolkata',
    startAt: '2027-03-17T14:00:00Z',
    endAt: '2027-03-17T14:30:00Z',
    resolution: 'exact',
    state: 'scheduled',
    overridden: false,
    version: 3,
    sequence: 2,
    response: 'needs_action',
    viewerLocalStart: '2027-03-17T10:00',
    viewerLocalEnd: '2027-03-17T10:30',
    title: 'Weekly sync',
    organizerId: 'owner',
    kind: 'recurring',
    recurring: true,
    meetingVersion: 4,
    meetingState: 'scheduled',
    canManage: true,
    ...over,
  };
}

beforeEach(() => {
  api.calls = [];
  api.fail = '';
  detail.extra = {};
  detail.occurrences = ['2027-03-03', '2027-03-10', '2027-03-17', '2027-03-24'].map((day, i) =>
    occurrence({ id: `occ-${i}`, recurrenceLocal: `${day}T19:30`, localStart: `${day}T19:30`, startAt: `${day}T14:00:00Z`, endAt: `${day}T14:30:00Z` }),
  );
});
afterEach(cleanup);

function openOptions() {
  fireEvent.click(screen.getByRole('button', { name: 'Meeting options' }));
}

it('groups occurrences by the viewer date, not the organizer date', () => {
  const late = occurrence({ id: 'occ-2', viewerLocalStart: '2027-03-16T23:30', viewerLocalEnd: '2027-03-17T00:00', localStart: '2027-03-17T09:00' });
  const days = meetingsByDay({ timeZone: 'America/New_York', complete: true, occurrences: [occurrence(), late] }, 'America/New_York');
  expect(days.get('2027-03-17')?.map((o) => o.id)).toEqual(['occ-1']);
  expect(days.get('2027-03-16')?.map((o) => o.id)).toEqual(['occ-2']);
});

it('moves finished meetings below the current schedule as their end time passes', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2027-03-17T14:25:00Z'));
    const earlier = occurrence({ id: 'earlier', title: 'Earlier meeting', endAt: '2027-03-17T14:15:00Z' });
    const current = occurrence({ id: 'current', title: 'Current meeting', callId: 'active-call', response: 'accepted' });
    const next = occurrence({ id: 'next', title: 'Next meeting', startAt: '2027-03-17T14:45:00Z', endAt: '2027-03-17T15:15:00Z' });
    const closed = occurrence({ id: 'closed', title: 'Ended early', endedAt: '2027-03-17T14:20:00Z', callId: 'ended-call' });
    const cancelled = occurrence({ id: 'cancelled', title: 'Cancelled meeting', meetingState: 'cancelled' });
    render(
      <MeetingAgenda
        company="company-1"
        zone="UTC"
        occurrences={[earlier, cancelled, next, closed, current]}
        names={() => 'Owner'}
        onChanged={vi.fn()}
      />,
    );
    const titles = () => screen.getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent);
    const row = (name: RegExp) => within(screen.getByRole('listitem', { name }));
    expect(titles()).toEqual(['Current meeting', 'Next meeting', 'Ended early', 'Earlier meeting', 'Cancelled meeting']);
    expect(row(/^Ended early/).getByText('Meeting is over')).toBeTruthy();
    expect(row(/^Ended early/).queryByRole('button', { name: 'Join meeting' })).toBeNull();
    expect(row(/^Current meeting/).getByRole('button', { name: 'Join meeting' })).toBeTruthy();
    expect(row(/^Cancelled meeting/).getByText('Cancelled')).toBeTruthy();

    act(() => vi.advanceTimersByTime(5 * 60_000));

    expect(titles()).toEqual(['Next meeting', 'Current meeting', 'Ended early', 'Earlier meeting', 'Cancelled meeting']);
    expect(row(/^Current meeting/).getByText('Meeting is over')).toBeTruthy();
    expect(row(/^Current meeting/).queryByRole('button', { name: 'Join meeting' })).toBeNull();
    expect(row(/^Next meeting/).getByRole('button', { name: 'Start meeting' })).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it('shows local and organizer times, answers for one occurrence with its version and cancels one', async () => {
  const onChanged = vi.fn();
  render(
    <MeetingAgenda
      company="company-1"
      zone="America/New_York"
      occurrences={[occurrence()]}
      names={() => 'Owner'}
      onChanged={onChanged}
      now={() => Date.parse('2027-03-01T00:00:00Z')}
    />,
  );
  expect(screen.getByText(/10:00/)).toBeTruthy();
  expect(screen.getByText(/19:30 Asia\/Kolkata/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^(Join|Start) meeting$/ })).toBeNull();
  openOptions();
  fireEvent.click(screen.getByRole('button', { name: 'Going' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.calls[0]).toEqual({
    path: '/companies/company-1/meetings/meet-1/rsvp',
    method: 'POST',
    body: { response: 'accepted', occurrenceId: 'occ-1', expectedVersion: 3 },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel this one' }));
  await waitFor(() => expect(api.calls).toHaveLength(2));
  expect(api.calls[1].body).toEqual({ occurrenceId: 'occ-1', expectedVersion: 3 });
  const ics = screen.getByRole('link', { name: 'Add to calendar (.ics)' });
  expect(ics.getAttribute('href')).toContain('/api/companies/company-1/meetings/meet-1/ics');
});

it('reports a stale answer instead of overwriting a newer schedule', async () => {
  api.fail = '/rsvp';
  render(
    <MeetingAgenda
      company="company-1"
      zone="America/New_York"
      occurrences={[occurrence()]}
      names={() => 'Owner'}
      onChanged={vi.fn()}
    />,
  );
  openOptions();
  fireEvent.click(screen.getByRole('button', { name: 'Maybe' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/changed/i);
});

it('joins inside the window through the prejoin, the lobby and start, and never offers join for a cancelled occurrence', async () => {
  const now = () => Date.parse('2027-03-17T13:50:00Z');
  const devices = { check: vi.fn(async () => ({ ok: true, blocking: '', audioOnly: false, warning: '' })), release: vi.fn() };
  const { rerender } = render(
    <MeetingAgenda
      company="company-1"
      zone="America/New_York"
      occurrences={[occurrence()]}
      names={() => 'Owner'}
      onChanged={vi.fn()}
      userId="owner"
      now={now}
      prejoinDevices={devices}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Start meeting' }));
  const join = await screen.findByRole('button', { name: 'Join meeting' });
  await waitFor(() => expect((join as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(join);
  expect((await screen.findByRole('dialog', { name: 'Video call · Weekly sync' })).textContent).toBe('call-1');
  const paths = api.calls.map((c) => c.path);
  expect(paths.indexOf('/companies/company-1/meetings/meet-1/lobby/join')).toBeLessThan(paths.indexOf('/companies/company-1/meetings/meet-1/start'));
  expect(paths.indexOf('/companies/company-1/meetings/meet-1/start')).toBeLessThan(paths.indexOf('/companies/company-1/calls/call-1/token'));
  expect(api.calls.find((c) => c.path.endsWith('/start'))).toMatchObject({ body: { occurrenceId: 'occ-1', callKind: 'video' } });
  expect(devices.release).toHaveBeenCalled();
  rerender(
    <MeetingAgenda
      company="company-1"
      zone="America/New_York"
      occurrences={[occurrence({ state: 'cancelled' })]}
      names={() => 'Owner'}
      onChanged={vi.fn()}
      now={now}
    />,
  );
  expect(screen.queryByRole('button', { name: /^(Join|Start) meeting$/ })).toBeNull();
  expect(screen.getByText(/^Cancelled/)).toBeTruthy();
});

function CalendarProbe() {
  const { calendar } = useMeetingCalendar('company-1', '2027-03-01', '2027-03-31', 'America/New_York');
  return <p>{calendar ? `${calendar.occurrences.length} meetings` : 'loading'}</p>;
}

it('reads the calendar for the viewer zone', async () => {
  render(<CalendarProbe />);
  expect(await screen.findByText('1 meetings')).toBeTruthy();
  expect(api.calls[0].path).toBe('/companies/company-1/meetings?from=2027-03-01&to=2027-03-31&timeZone=America%2FNew_York');
});

it('shows an over-midnight meeting on both viewer days', () => {
  const late = occurrence({ id: 'late', viewerLocalStart: '2027-03-16T23:30', viewerLocalEnd: '2027-03-17T00:30' });
  const days = meetingsByDay({ timeZone: 'UTC', complete: true, occurrences: [late] }, 'UTC');
  expect(days.get('2027-03-16')?.map((o) => o.id)).toEqual(['late']);
  expect(days.get('2027-03-17')?.map((o) => o.id)).toEqual(['late']);
});

function agenda(now: number) {
  const onChanged = vi.fn();
  render(
    <MeetingAgenda
      company="company-1"
      zone="America/New_York"
      occurrences={[occurrence({ id: 'occ-2', startAt: '2027-03-17T14:00:00Z', endAt: '2027-03-17T14:30:00Z', version: 3 })]}
      names={(id) => ({ owner: 'Owner' })[id] ?? ''}
      onChanged={onChanged}
      now={() => now}
    />,
  );
  openOptions();
  return onChanged;
}

it('edits a running series as this and following, sending only the changed rule', async () => {
  const onChanged = agenda(Date.parse('2027-03-12T00:00:00Z')); // two meetings held
  fireEvent.click(screen.getByRole('button', { name: 'Edit series' }));
  expect((await screen.findByRole('note')).textContent).toBe(
    'Changes to the time or repeat apply to this and following meetings from 2027-03-17. Earlier meetings stay as they were.',
  );
  expect((screen.getByLabelText('Date') as HTMLInputElement).value).toBe('2027-03-17');
  fireEvent.click(screen.getByLabelText('Fri'));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  const patch = api.calls.find((c) => c.method === 'PATCH');
  expect(patch).toEqual({
    path: '/companies/company-1/meetings/meet-1',
    method: 'PATCH',
    body: { expectedVersion: 4, recurrence: { frequency: 'weekly', interval: 1, byDay: ['WE', 'FR'], count: 4 } },
  });
});

it('offers a refresh when the meeting changed meanwhile', async () => {
  agenda(Date.parse('2027-03-01T00:00:00Z'));
  fireEvent.click(screen.getByRole('button', { name: 'Edit series' }));
  await screen.findByLabelText('Title');
  api.fail = '/meetings/meet-1';
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Renamed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toMatch(/changed since you opened it/);
  api.fail = '';
  const reads = api.calls.filter((c) => !c.method && c.path.endsWith('/meetings/meet-1')).length;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(api.calls.filter((c) => !c.method && c.path.endsWith('/meetings/meet-1')).length).toBe(reads + 1));
});

it('moves one occurrence in its own zone and invites people through /invite', async () => {
  const onChanged = agenda(Date.parse('2027-03-01T00:00:00Z'));
  fireEvent.click(screen.getByRole('button', { name: 'Move this one' }));
  expect(screen.getByText('Only this meeting moves. Time in Asia/Kolkata.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Time'), { target: { value: '20:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Move' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.calls.find((c) => c.method === 'PATCH')).toEqual({
    path: '/companies/company-1/meetings/meet-1/occurrences/occ-2',
    method: 'PATCH',
    body: { expectedVersion: 3, localStart: '2027-03-17T20:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  // Already invited (owner, alice) and inactive members are not offered.
  const peer = await screen.findByLabelText('Peer');
  expect(screen.queryByLabelText('Alice')).toBeNull();
  expect(screen.queryByLabelText('Gone')).toBeNull();
  fireEvent.click(peer);
  fireEvent.click(screen.getAllByRole('button', { name: 'Invite' }).at(-1)!);
  await waitFor(() => expect(api.calls.some((c) => c.path.endsWith('/invite'))).toBe(true));
  expect(api.calls.find((c) => c.path.endsWith('/invite'))).toEqual({
    path: '/companies/company-1/meetings/meet-1/invite',
    method: 'POST',
    body: { expectedVersion: 4, inviteeIds: ['peer'] },
  });
});

it('manages one occurrence kept by a series a split ended, but not the series', async () => {
  const onChanged = vi.fn();
  render(
    <MeetingAgenda
      company="company-1"
      zone="America/New_York"
      occurrences={[occurrence({ id: 'occ-k', version: 5, overridden: true, canManage: false, canManageOccurrence: true })]}
      names={(id) => ({ owner: 'Owner' })[id] ?? ''}
      onChanged={onChanged}
      now={() => Date.parse('2027-03-01T00:00:00Z')}
    />,
  );
  openOptions();
  for (const name of ['Edit series', 'Invite', 'Cancel series']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.getByRole('button', { name: 'Move this one' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel this one' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.calls.find((c) => c.path.endsWith('/cancel'))).toEqual({
    path: '/companies/company-1/meetings/meet-1/cancel',
    method: 'POST',
    body: { occurrenceId: 'occ-k', expectedVersion: 5 },
  });
});

it('opens a reminder at its occurrence with Join, and says so when it was cancelled', async () => {
  const devices = { check: vi.fn(async () => ({ ok: true, blocking: '', audioOnly: false, warning: '' })), release: vi.fn() };
  const { unmount } = render(
    <MeetingReminderDialog
      company="company-1"
      userId="alice"
      meetingId="meet-1"
      occurrenceId="occ-2"
      zone="America/New_York"
      now={() => Date.parse('2027-03-17T13:50:00Z')}
      onClose={vi.fn()}
      devices={devices}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Join meeting' }));
  const prejoin = await screen.findByRole('button', { name: 'Join meeting' });
  await waitFor(() => expect((prejoin as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(prejoin);
  await screen.findByRole('dialog', { name: 'Video call · Weekly sync' });
  expect(api.calls.find((c) => c.path.endsWith('/start'))?.body).toEqual({ occurrenceId: 'occ-2', callKind: 'video' });
  expect(api.calls[0].path).toBe('/companies/company-1/meetings/meet-1?timeZone=America%2FNew_York');
  unmount();
  detail.occurrences = detail.occurrences.map((o) => ((o as MeetingOccurrence).id === 'occ-2' ? { ...(o as MeetingOccurrence), state: 'cancelled' } : o));
  render(
    <MeetingReminderDialog
      company="company-1"
      userId="alice"
      meetingId="meet-1"
      occurrenceId="occ-2"
      zone="America/New_York"
      now={() => Date.parse('2027-03-17T13:50:00Z')}
      onClose={vi.fn()}
    />,
  );
  expect(await screen.findByText('This meeting was cancelled or moved.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Join meeting' })).toBeNull();
});
