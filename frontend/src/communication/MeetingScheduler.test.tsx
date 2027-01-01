// @vitest-environment happy-dom
// Connect 2.0 T036 on web: the meetings agenda in the Calendar view.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { chooseOption } from '../test/select';
import { clearCompanyPeople } from '../../../shared/communication/companyPeople';
import { clearMeetingDrafts, type MeetingOccurrence } from '../../../shared/communication/meetings';

const api = vi.hoisted(() => ({
  calls: [] as { path: string; method?: string; body?: unknown }[],
  fail: '' as string,
  invitation: null as unknown,
  duplicateNames: false,
  rooms: [] as object[],
  directory: [] as object[],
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
      if (path.endsWith('/meeting-invitation')) return api.invitation;
      if (path.includes('/connect/v2/search/people')) return { people: api.directory };
      if (path.endsWith('/conversations') && options.method === 'POST') return { id: 'made' };
      if (path.endsWith('/conversations')) return { conversations: api.rooms };
      if (path.endsWith('/meetings') && options.method === 'POST') return { ...meetingDetail(), ...(options.body as object) };
      if (path.includes('/meetings?'))
        return {
          from: '2027-03-01',
          to: '2027-03-31',
          timeZone: 'America/New_York',
          occurrences: [occurrence()],
          complete: true,
        };
      if (path.endsWith('/start')) return { callId: 'call-1', occurrenceId: 'occ-1' };
      if (path.endsWith('/token')) return { token: 'grant', url: 'wss://rtc.test', call: { id: 'call-1', kind: 'video' } };
      if (path.endsWith('/guest-links') && options.method === 'POST') return {
        link: { id: 'link-1', occurrenceId: 'occ-2', label: '', state: 'active', maxUses: 1, useCount: 0, expiresAt: new Date(Date.now() + 3_600_000).toISOString(), createdAt: new Date().toISOString() },
        token: 'cmg_' + 'ab'.repeat(32),
        url: 'https://app.example/#/meet?invite=cmg_' + 'ab'.repeat(32),
      };
      if (path.includes('/guest-links')) return { links: [] };
      if (/\/meetings\/meet-1(\?|$)/.test(path) && !options.method) return meetingDetail();
      if (path === '/companies/company-1/conversations/room-1')
        return { members: [{ userId: 'owner', active: true }, { userId: 'alice', displayName: api.duplicateNames ? 'Sam' : 'Alice', active: true }, { userId: 'peer', displayName: api.duplicateNames ? 'Sam' : 'Peer', active: true }, { userId: 'gone', displayName: 'Gone', active: false }] };
      // T038: the lobby view and the join request (an invitee enters directly).
      if (path.includes('/lobby'))
        return {
          lobby: { occurrenceId: new URL(path, 'https://local.test').searchParams.get('occurrenceId') ?? (options.body as { occurrenceId?: string } | undefined)?.occurrenceId ?? 'occ-1', locked: false, lobbyMode: 'guests', capacity: 100, seatsTaken: 0, version: 0, canManage: false },
          you: { state: path.endsWith('/lobby/join') ? 'admitted' : 'none', canRequest: true },
          entries: [],
          pollAfterMs: 3000,
        };
      return {};
    }),
  };
});

import { MeetingAgenda, MeetingReminderDialog, ScheduleMeetingDialog, meetingsByDay, useMeetingCalendar } from './MeetingScheduler';
import { MeetingInvitationCard } from './MeetingInvitationCard';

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
  clearMeetingDrafts();
  api.duplicateNames = false;
  api.rooms = [{ id: 'room-1', kind: 'group', title: 'Team' }];
  api.calls = [];
  api.fail = '';
  api.invitation = null;
  api.directory = [{ id: 'far', name: 'Farida', title: 'Site engineer' }];
  clearCompanyPeople();
  detail.extra = {};
  detail.occurrences = ['2027-03-03', '2027-03-10', '2027-03-17', '2027-03-24'].map((day, i) =>
    occurrence({ id: `occ-${i}`, recurrenceLocal: `${day}T19:30`, localStart: `${day}T19:30`, startAt: `${day}T14:00:00Z`, endAt: `${day}T14:30:00Z` }),
  );
});
afterEach(cleanup);

function openOptions() {
  fireEvent.click(screen.getByRole('button', { name: /^Details, / }));
}
/** The rare actions stand behind More. */
function choose(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name: /^More for / }));
  fireEvent.click(screen.getByRole('button', { name }));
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
    const cancelled = occurrence({ id: 'cancelled', title: 'Cancelled meeting', state: 'cancelled', meetingState: 'cancelled' });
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
    expect(row(/^Ended early/).queryByText('Running now')).toBeNull();
    expect(row(/^Ended early/).queryByRole('button', { name: /^Join / })).toBeNull();
    expect(row(/^Current meeting/).getByText('Running now')).toBeTruthy();
    expect(row(/^Current meeting/).getByRole('button', { name: /^Join / })).toBeTruthy();
    expect(row(/^Cancelled meeting/).getByText(/, Cancelled$/)).toBeTruthy();

    act(() => vi.advanceTimersByTime(5 * 60_000));

    expect(titles()).toEqual(['Next meeting', 'Current meeting', 'Ended early', 'Earlier meeting', 'Cancelled meeting']);
    expect(row(/^Current meeting/).queryByText('Running now')).toBeNull();
    expect(row(/^Current meeting/).queryByRole('button', { name: /^Join / })).toBeNull();
    expect(row(/^Next meeting/).getByRole('button', { name: /^Start / })).toBeTruthy();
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
  expect(screen.queryByRole('button', { name: /^(Join|Start) / })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.calls.find((c) => c.path.endsWith('/rsvp'))).toEqual({
    path: '/companies/company-1/meetings/meet-1/rsvp',
    method: 'POST',
    body: { response: 'accepted', occurrenceId: 'occ-1', expectedVersion: 3 },
  });
  if (!screen.queryByRole('button', { name: /^More for / })) openOptions();
  expect(screen.getByText(/19:30–20:00 Asia\/Kolkata/)).toBeTruthy();
  choose(/^Cancel this date/);
  await screen.findByText(/^Only this date is cancelled/);
  expect(api.calls.some((c) => c.path.endsWith('/cancel'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel this date' }));
  await waitFor(() => expect(api.calls.find((c) => c.path.endsWith('/cancel'))?.body).toEqual({ occurrenceId: 'occ-1', expectedVersion: 3 }));
  const ics = screen.getByRole('link', { name: 'Add to my calendar' });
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
  fireEvent.click(screen.getByRole('button', { name: /^Start / }));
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
  expect(screen.queryByRole('button', { name: /^(Join|Start) / })).toBeNull();
  expect(screen.getByText(/, Cancelled$/)).toBeTruthy();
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
  expect(screen.getByText(/Last date 2027-03-24/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Fri'));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  const patch = api.calls.find((c) => c.method === 'PATCH');
  expect(patch).toEqual({
    path: '/companies/company-1/meetings/meet-1',
    method: 'PATCH',
    body: { expectedVersion: 4, recurrence: { frequency: 'weekly', interval: 1, byDay: ['WE', 'FR'], count: 4 } },
  });
});

it('keeps blank and invalid numeric drafts and full multibyte text for correction before editing', async () => {
  const onChanged = agenda(Date.parse('2027-03-01T00:00:00Z'));
  fireEvent.click(screen.getByRole('button', { name: 'Edit series' }));
  const title = await screen.findByLabelText('Title') as HTMLInputElement;
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  chooseOption(screen.getByRole('combobox', { name: 'Length' }), 'other');
  for (const [name, value] of [['Duration (minutes)', '1440'], ['Every how many weeks', '2'], ['Number of meetings', '5']]) {
    const field = screen.getByLabelText(name) as HTMLInputElement;
    for (const invalid of ['', '1.5', '-30']) {
      fireEvent.change(field, { target: { value: invalid } });
      save();
      expect(field.value).toBe(invalid);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toBeTruthy();
      expect(document.activeElement).toBe(field);
      expect(api.calls.some((call) => call.method === 'PATCH')).toBe(false);
    }
    fireEvent.change(field, { target: { value } });
  }
  fireEvent.change(title, { target: { value: 'क'.repeat(67) } });
  save();
  expect(screen.getByText('This title is too long. Shorten it.')).toBeTruthy();
  expect(document.activeElement).toBe(title);
  expect(title.value).toBe('क'.repeat(67));
  fireEvent.change(title, { target: { value: 'क'.repeat(66) } });
  save();
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
    durationMinutes: 1440, recurrence: { interval: 2, count: 5 }, title: 'क'.repeat(66),
  });
});

it('accepts a corrected five minute move without reinterpreting a pasted duration', async () => {
  const onChanged = agenda(Date.parse('2027-03-01T00:00:00Z'));
  choose(/^Move this date/);
  const duration = screen.getByLabelText('Duration (minutes)') as HTMLInputElement;
  for (const value of ['', '-30', '1.5']) {
    fireEvent.change(duration, { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Move meeting' }));
    expect(duration.value).toBe(value);
    expect(screen.getByRole('alert').textContent).toContain('whole minutes');
    expect(api.calls.some((call) => call.method === 'PATCH')).toBe(false);
  }
  fireEvent.change(duration, { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Move meeting' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({ durationMinutes: 5 });
});

it('offers a refresh when the meeting changed meanwhile', async () => {
  agenda(Date.parse('2027-03-01T00:00:00Z'));
  fireEvent.click(screen.getByRole('button', { name: 'Edit series' }));
  await screen.findByLabelText('Title');
  api.fail = '/meetings/meet-1';
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Renamed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toMatch(/changed since you opened it/);
  api.fail = '';
  const reads = api.calls.filter((c) => !c.method && c.path.endsWith('/meetings/meet-1')).length;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(api.calls.filter((c) => !c.method && c.path.endsWith('/meetings/meet-1')).length).toBe(reads + 1));
});

it('moves one occurrence in its own zone and invites people through /invite', async () => {
  const onChanged = agenda(Date.parse('2027-03-01T00:00:00Z'));
  choose(/^Move this date/);
  expect(screen.getByText('Only this date moves. The other dates stay.')).toBeTruthy();
  expect(screen.getByText(/^Times are in /).textContent).toContain('India Standard Time');
  fireEvent.change(screen.getByLabelText('Start'), { target: { value: '20:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Move meeting' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.calls.find((c) => c.method === 'PATCH')).toEqual({
    path: '/companies/company-1/meetings/meet-1/occurrences/occ-2',
    method: 'PATCH',
    body: { expectedVersion: 3, localStart: '2027-03-17T20:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Invite people' }));
  // Already invited (owner, alice) and inactive members are not offered.
  const peer = await screen.findByRole('checkbox', { name: 'Peer' });
  expect(screen.queryByRole('checkbox', { name: 'Alice' })).toBeNull();
  expect(screen.queryByRole('checkbox', { name: 'Gone' })).toBeNull();
  fireEvent.click(peer);
  fireEvent.click(screen.getAllByRole('button', { name: 'Invite' }).at(-1)!);
  await waitFor(() => expect(api.calls.some((c) => c.path.endsWith('/invite'))).toBe(true));
  expect(api.calls.find((c) => c.path.endsWith('/invite'))).toEqual({
    path: '/companies/company-1/meetings/meet-1/invite',
    method: 'POST',
    body: { expectedVersion: 4, inviteeIds: ['peer'] },
  });
});

it('offers confirmed series takeover only when the API reports eligibility', async () => {
  detail.extra = { canManage: false, canTakeOver: true };
  const onChanged = vi.fn();
  render(<MeetingAgenda company="company-1" userId="alice" zone="UTC" occurrences={[occurrence({ id: 'occ-2', canManage: false, canTakeOver: true })]}
    names={() => 'Member'} onChanged={onChanged} now={() => Date.parse('2027-03-01T00:00:00Z')} />);
  openOptions();
  expect(screen.queryByRole('button', { name: 'Transfer organizer' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Take over meeting' }));
  const confirm = await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Take over meeting' }) as HTMLButtonElement;
  await waitFor(() => expect(confirm.disabled).toBe(false));
  fireEvent.click(confirm);
  await waitFor(() => expect(api.calls.find((c) => c.path.endsWith('/organizer'))?.body).toEqual({ expectedVersion: 4, userId: 'alice' }));
});

it('labels duplicate names distinctly in the roster and repeats the transfer target', async () => {
  api.duplicateNames = true;
  render(<MeetingAgenda company="company-1" userId="owner" zone="UTC" occurrences={[occurrence({ id: 'occ-2' })]}
    names={() => 'Member'} people={[{ id: 'alice', name: 'Sam', employeeId: 'SCH-A' }, { id: 'peer', name: 'Sam', employeeId: 'SCH-B' }]}
    onChanged={vi.fn()} now={() => Date.parse('2027-03-01T00:00:00Z')} />);
  openOptions();
  fireEvent.click(await screen.findByRole('button', { name: 'Change people' }));
  expect(await screen.findByRole('checkbox', { name: 'Sam · SCH-A' })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: 'Sam · SCH-B' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  choose('Give to another organizer');
  const selector = await screen.findByRole('combobox', { name: 'New organizer' });
  await waitFor(() => expect(api.calls.filter((c) => c.path.endsWith('/conversations/room-1')).length).toBeGreaterThan(1));
  chooseOption(selector, 'peer');
  expect(selector.textContent).toBe('Sam · SCH-B');
});

// Owner, 26 December 2026: one form, and nobody chooses a conversation
const PEOPLE = [{ id: 'owner', name: 'Owner' }, { id: 'alice', name: 'Alice' }, { id: 'peer', name: 'Peer' }, { id: 'dev', name: 'Dev' }, { id: 'left', name: 'Left', active: false }];
async function planWith(...names: string[]) {
  const onScheduled = vi.fn();
  render(<ScheduleMeetingDialog company="company-1" userId="owner" people={PEOPLE} zone="UTC" date="2099-03-01" onClose={vi.fn()} onScheduled={onScheduled} />);
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Slab pour' } });
  await pick(...names);
  return onScheduled;
}
async function pick(...names: string[]) {
  for (const name of names) fireEvent.click(await screen.findByRole('checkbox', { name }));
}
const posted = () => api.calls.filter(({ method }) => method === 'POST').map(({ path, body }) => [path.split('/').at(-1), body]);
const schedule = async () => {
  await act(async () => {
    fireEvent.submit(document.querySelector('form.meeting-schedule-form')!);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
};

it('plans with one person in the private conversation', async () => {
  const onScheduled = await planWith('Alice');
  expect(screen.queryByRole('checkbox', { name: 'Left' })).toBeNull();
  await schedule();
  expect(posted()).toEqual([
    ['conversations', { kind: 'dm', public: false, participantIds: ['alice'] }],
    ['meetings', expect.objectContaining({ conversationId: 'made', inviteeIds: ['alice'], title: 'Slab pour' })],
  ]);
  expect(onScheduled).toHaveBeenCalledOnce();
});

it('takes minutes unless the person turns them off', async () => {
  await planWith('Alice');
  const box = screen.getByRole('checkbox', { name: 'Take minutes' });
  expect(box.getAttribute('aria-checked')).toBe('true');
  expect(screen.getByText(/written down, when your company has minutes on/)).toBeTruthy();
  fireEvent.click(box);
  expect(screen.getByText('This meeting is not written down.')).toBeTruthy();
  await schedule();
  expect(posted().at(-1)).toEqual(['meetings', expect.objectContaining({ takeMinutes: false })]);
});

it('changes the minutes of a planned meeting, and hides the switch on an older server', async () => {
  const onChanged = agenda(Date.parse('2027-03-12T00:00:00Z'));
  fireEvent.click(screen.getByRole('button', { name: 'Edit series' }));
  await screen.findByLabelText('Date');
  expect(screen.queryByRole('checkbox', { name: 'Take minutes' })).toBeNull();
  cleanup();
  const extra = detail.extra;
  detail.extra = { ...extra, takeMinutes: true };
  try {
    const changed = agenda(Date.parse('2027-03-12T00:00:00Z'));
    fireEvent.click(screen.getByRole('button', { name: 'Edit series' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Take minutes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ expectedVersion: 4, takeMinutes: false });
  } finally {
    detail.extra = extra;
  }
  expect(onChanged).not.toHaveBeenCalled();
});

it('shows every colleague by name, also from other departments, and invites several of them', async () => {
  api.directory = [{ id: 'owner', name: 'Owner', title: '' }, { id: 'alice', name: 'Alice', title: '' }, { id: 'far', name: 'Farida', title: 'Site engineer' }, { id: 'omar', name: 'Omar', title: 'Accountant' }];
  await planWith('Alice', 'Farida Site engineer', 'Omar Accountant');
  const list = within(screen.getByRole('list', { name: 'Colleagues' }));
  expect(list.getAllByRole('checkbox')).toHaveLength(5);
  expect(list.queryByRole('checkbox', { name: 'Owner' })).toBeNull();
  expect(screen.getByText('3 people chosen')).toBeTruthy();
  const search = screen.getByRole('searchbox', { name: 'Find a colleague by name or job' });
  fireEvent.change(search, { target: { value: 'ACCOUNT' } });
  expect(list.getAllByRole('checkbox')).toHaveLength(1);
  fireEvent.change(search, { target: { value: 'nobody like this' } });
  expect(screen.getByText('Nobody matches “nobody like this”.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove Omar' }));
  await schedule();
  expect(posted()[0]).toEqual(['conversations', { kind: 'group', title: 'Alice, Farida', public: false, participantIds: ['alice', 'far'] }]);
});

it('keeps the known people when the list of colleagues does not load, and tries again', async () => {
  api.fail = 'limit=50';
  await planWith('Alice');
  expect(await screen.findByText('Not all colleagues could be loaded. The list may be incomplete.')).toBeTruthy();
  api.fail = '';
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('checkbox', { name: 'Farida Site engineer' })).toBeTruthy();
});

it('puts the cursor into the first wrong field and says what is wrong there', async () => {
  await planWith();
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: ' ' } });
  await schedule();
  const title = screen.getByLabelText('Title');
  expect(document.activeElement).toBe(title);
  expect(document.getElementById(title.getAttribute('aria-describedby')!)?.textContent).toBe('Give the meeting a title.');
  fireEvent.change(title, { target: { value: 'Slab pour' } });
  expect(title.getAttribute('aria-invalid')).toBeNull();
  await schedule();
  expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Find a colleague by name or job' }));
  expect(posted()).toEqual([]);
});

it('takes the group that these people have, and makes one when there is none', async () => {
  const first = await planWith('Alice', 'Peer');
  await schedule();
  expect(posted()).toEqual([['meetings', expect.objectContaining({ conversationId: 'room-1', inviteeIds: ['alice', 'peer'] })]]);
  expect(first).toHaveBeenCalledOnce();
  cleanup();
  api.calls = [];
  await planWith('Alice', 'Dev');
  await schedule();
  expect(posted()[0]).toEqual(['conversations', { kind: 'group', title: 'Alice, Dev', public: false, participantIds: ['alice', 'dev'] }]);
});

it('creates a guest link after choosing the allowance and finishes the plan with Done', async () => {
  const onScheduled = await planWith('Alice');
  fireEvent.click(screen.getByRole('checkbox', { name: 'People outside the company can join' }));
  await schedule();
  fireEvent.click(await screen.findByRole('button', { name: 'Create guest link' }));
  const link = (await screen.findByRole('textbox', { name: 'Guest link' })) as HTMLInputElement;
  expect(link.value).toContain('https://app.example/#/meet?invite=');
  expect(posted().filter(([path]) => path === 'meetings')).toHaveLength(1);
  expect(posted().filter(([path]) => path === 'guest-links')).toEqual([
    ['guest-links', { occurrenceId: expect.any(String), maxUses: 10 }],
  ]);
  const words = encodeURIComponent(link.value);
  expect(screen.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')).toContain(words);
  expect(screen.getByRole('link', { name: 'Email' }).getAttribute('href')).toContain(words);
  expect(onScheduled).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(onScheduled).toHaveBeenCalledOnce();
});

it('needs nobody of the company when people from outside can join', async () => {
  await planWith();
  await schedule();
  expect(posted()).toEqual([]);
  expect(screen.getByText('Choose at least one person, or let people outside the company join.')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'People outside the company can join' }));
  await schedule();
  fireEvent.click(await screen.findByRole('button', { name: 'Create guest link' }));
  expect(await screen.findByRole('textbox', { name: 'Guest link' })).toBeTruthy();
  expect(posted().map(([path]) => path)).toEqual(['conversations', 'meetings', 'guest-links']);
  expect(posted()[0][1]).toEqual({ kind: 'group', title: 'Meetings with guests', public: false, participantIds: [] });
  expect(posted()[1][1]).toMatchObject({ conversationId: 'made', inviteeIds: [] });
});

it('allows 15 guest requests when creating a link from the meeting', async () => {
  agenda(Date.parse('2027-03-01T00:00:00Z'));
  fireEvent.click(screen.getByRole('button', { name: /^Guest link, / }));
  expect(posted()).toEqual([]);
  fireEvent.change(await screen.findByRole('spinbutton', { name: 'Uses' }), { target: { value: '15' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create guest link' }));
  expect(((await screen.findByRole('textbox', { name: 'Guest link' })) as HTMLInputElement).value).toContain('invite=');
  expect(posted()).toEqual([['guest-links', { occurrenceId: 'occ-2', maxUses: 15 }]]);
});

it('says who is missing, and who is not in a conversation that was chosen', async () => {
  await planWith();
  await schedule();
  expect(screen.getByText('Choose at least one person, or let people outside the company join.')).toBeTruthy();
  await pick('Dev');
  fireEvent.click(screen.getByRole('button', { name: 'More options' }));
  const room = screen.getByRole('combobox', { name: 'Chat' });
  chooseOption(room, 'room-1');
  expect(await screen.findByText(/^Not in the chat “.+”: Dev\.$/)).toBeTruthy();
  await schedule();
  expect(posted()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Use a chat with only these people' }));
  await schedule();
  expect(posted().at(-1)).toEqual(['meetings', expect.objectContaining({ conversationId: 'made', inviteeIds: ['dev'] })]);
});

it('keeps the same key and conversation for a second try, and looks again when the people change', async () => {
  await planWith('Alice');
  api.fail = '/meetings';
  await schedule();
  await schedule();
  const tries = posted().filter(([path]) => path === 'meetings').map(([, body]) => body as { retryKey: string; conversationId: string });
  expect(tries).toHaveLength(2);
  expect(tries[1]).toEqual(tries[0]);
  expect(posted().filter(([path]) => path === 'conversations')).toHaveLength(1);
  await pick('Peer');
  await schedule();
  expect(posted().at(-1)).toEqual(['meetings', expect.objectContaining({ conversationId: 'room-1', inviteeIds: ['alice', 'peer'] })]);
});

it('restores an unsent scheduling draft after closing the dialog', async () => {
  const props = { company: 'company-1', userId: 'owner', zone: 'UTC', date: '2027-03-01', onClose: vi.fn(), onScheduled: vi.fn() };
  const first = render(<ScheduleMeetingDialog {...props} />);
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Unsent meeting title' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(props.onClose).toHaveBeenCalled();
  first.unmount();
  render(<ScheduleMeetingDialog {...props} />);
  expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Unsent meeting title');
  fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
  expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('');
});

it('creates a guest link for the selected recurring occurrence and preserves it while switching invitation methods', async () => {
  agenda(Date.parse('2027-03-01T00:00:00Z'));
  fireEvent.click(screen.getByRole('button', { name: 'Invite people' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Peer' }));
  fireEvent.click(screen.getByRole('button', { name: 'Guest link' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Create guest link' }));
  const link = await screen.findByRole('textbox', { name: 'Guest link' }) as HTMLInputElement;
  expect(link.value).toContain('https://app.example/#/meet?invite=');
  expect(api.calls.find((c) => c.path.endsWith('/guest-links') && c.method === 'POST')).toEqual({
    path: '/companies/company-1/meetings/meet-1/guest-links',
    method: 'POST',
    body: { occurrenceId: 'occ-2', maxUses: 10 },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Colleagues' }));
  expect((screen.getByRole('checkbox', { name: 'Peer' }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Guest link' }));
  expect(screen.getByRole('textbox', { name: 'Guest link' })).toBe(link);
  expect(api.calls.filter((c) => c.path.endsWith('/guest-links') && c.method === 'POST')).toHaveLength(1);
});

it('manages one occurrence kept by a series a split ended, but not the series', async () => {
  const onChanged = vi.fn();
  const retained = occurrence({ id: 'occ-k', version: 5, overridden: true, canManage: false, canManageOccurrence: true });
  detail.occurrences = [retained];
  detail.extra.canManage = false;
  render(
    <MeetingAgenda
      company="company-1"
      zone="America/New_York"
      occurrences={[retained]}
      names={(id) => ({ owner: 'Owner' })[id] ?? ''}
      onChanged={onChanged}
      now={() => Date.parse('2027-03-01T00:00:00Z')}
    />,
  );
  openOptions();
  for (const name of ['Edit series', 'Invite people', 'Change people']) expect(screen.queryByRole('button', { name })).toBeNull();
  if (!screen.queryByRole('button', { name: /^More for / })) openOptions();
  expect(screen.getByText(/19:30–20:00 Asia\/Kolkata/)).toBeTruthy();
  choose(/^Cancel this date/);
  await screen.findByText(/^Only this date is cancelled/);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel this date' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.calls.find((c) => c.path.endsWith('/cancel'))).toEqual({
    path: '/companies/company-1/meetings/meet-1/cancel',
    method: 'POST',
    body: { occurrenceId: 'occ-k', expectedVersion: 5 },
  });
});

it('keeps ended dates in history and removes response and management actions', () => {
  const ended = occurrence({ endedAt: '2027-03-17T14:01:00Z', meetingState: 'cancelled', callIds: ['first', 'second'] });
  render(<MeetingAgenda company="company-1" zone="UTC" occurrences={[ended]} names={() => 'Owner'} onChanged={vi.fn()} now={() => Date.parse('2027-03-17T14:10:00Z')} />);
  openOptions();
  for (const name of ['Yes', 'Change people', 'Edit series', /^More for /]) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.getByRole('button', { name: 'Meeting recap, part 1' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Meeting recap, part 2' })).toBeTruthy();
});

it('rechecks an open reminder at the join boundary and the effective end', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2027-03-17T13:44:59Z'));
    render(<MeetingReminderDialog company="company-1" userId="alice" meetingId="meet-1" occurrenceId="occ-2" zone="UTC" onClose={vi.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: 'Join meeting' })).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByRole('button', { name: 'Join meeting' })).toBeTruthy();
    detail.occurrences = detail.occurrences.map((raw) => (raw as MeetingOccurrence).id === 'occ-2' ? { ...(raw as MeetingOccurrence), endedAt: '2027-03-17T13:45:03Z' } : raw);
    await act(async () => { window.dispatchEvent(new Event('focus')); await Promise.resolve(); });
    expect(screen.getByText('Meeting ended.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join meeting' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Going' })).toBeNull();
  } finally { vi.useRealTimers(); }
});

it('shows the early-ended invitation as ended without a join action', async () => {
  api.invitation = occurrence({ endedAt: '2027-03-17T14:01:00Z' });
  render(<MeetingInvitationCard company="company-1" userId="alice" conversationId="invite-room" messageId="message-1" />);
  expect(await screen.findByText('Meeting ended')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Join meeting' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'View meeting' })).toBeNull();
});

it('replaces the invitee roster, transfers organizer, and records a whole-series response with its version', async () => {
  const onChanged = agenda(Date.parse('2027-03-01T00:00:00Z'));
  fireEvent.click(await screen.findByRole('button', { name: 'Change people' }));
  const alice = await screen.findByRole('checkbox', { name: 'Alice' });
  expect((alice as HTMLInputElement).checked).toBe(true);
  fireEvent.click(alice);
  fireEvent.click(screen.getByRole('button', { name: 'Save people' }));
  await waitFor(() => expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ expectedVersion: 4, inviteeIds: [] }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  choose('Give to another organizer');
  const transfer = await screen.findByRole('combobox', { name: 'New organizer' });
  await waitFor(() => expect(api.calls.some((c) => c.path.endsWith('/conversations/room-1'))).toBeTruthy());
  chooseOption(transfer, 'peer');
  fireEvent.click(screen.getByRole('button', { name: 'Give to this person' }));
  await waitFor(() => expect(api.calls.find((c) => c.path.endsWith('/organizer'))?.body).toEqual({ expectedVersion: 4, userId: 'peer' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
  choose('Answer for all dates');
  fireEvent.click(await screen.findByRole('radio', { name: 'Maybe' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
  await waitFor(() => expect(api.calls.find((c) => c.path.endsWith('/rsvp'))?.body).toEqual({ expectedVersion: 4, response: 'tentative' }));
});

it('preserves an until-date rule and allows saving the description', async () => {
  detail.extra = { recurrence: { frequency: 'weekly', interval: 1, byDay: ['WE'], until: '2027-03-24' }, description: 'Existing description' };
  agenda(Date.parse('2027-03-01T00:00:00Z'));
  fireEvent.click(screen.getByRole('button', { name: 'Edit series' }));
  expect((await screen.findByLabelText('Last date') as HTMLInputElement).value).toBe('2027-03-24');
  expect(screen.queryByLabelText('Number of meetings')).toBeNull();
  expect(screen.getByText(/Last date 2027-03-24/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Updated description' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ expectedVersion: 4, description: 'Updated description' }));
});

it('speaks of the seats only when there are too few', async () => {
  render(<ScheduleMeetingDialog company="company-1" userId="owner" zone="UTC" date="2027-03-01" capacity={1} onClose={vi.fn()} onScheduled={vi.fn()} />);
  expect(screen.queryByText(/has 1 seat/)).toBeNull();
  fireEvent.click(await screen.findByRole('checkbox', { name: /Farida/ }));
  expect(screen.getByText(/1 people are invited|1 person is invited/).textContent).toContain('has 1 seat');
  fireEvent.click(screen.getByRole('button', { name: 'More options' }));
  expect(screen.getByLabelText('Meeting type')).toBeTruthy();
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
