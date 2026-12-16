// @vitest-environment happy-dom
// Connect 2.0 T036 on web: the meetings agenda in the Calendar view.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MeetingOccurrence } from '../../../shared/communication/meetings';

const api = vi.hoisted(() => ({
  calls: [] as { path: string; method?: string; body?: unknown }[],
  fail: '' as string,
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

import { MeetingAgenda, meetingsByDay, useMeetingCalendar } from './MeetingScheduler';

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
});
afterEach(cleanup);

it('groups occurrences by the viewer date, not the organizer date', () => {
  const late = occurrence({ id: 'occ-2', viewerLocalStart: '2027-03-16T23:30', localStart: '2027-03-17T09:00' });
  const days = meetingsByDay({ timeZone: 'America/New_York', complete: true, occurrences: [occurrence(), late] }, 'America/New_York');
  expect(days.get('2027-03-17')?.map((o) => o.id)).toEqual(['occ-1']);
  expect(days.get('2027-03-16')?.map((o) => o.id)).toEqual(['occ-2']);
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
      onOpenRoom={vi.fn()}
      now={() => Date.parse('2027-03-01T00:00:00Z')}
    />,
  );
  expect(screen.getByText(/10:00/)).toBeTruthy();
  expect(screen.getByText(/19:30 Asia\/Kolkata/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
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
      onOpenRoom={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Maybe' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/changed/i);
});

it('joins inside the window through the prejoin, the lobby and start, and never offers join for a cancelled occurrence', async () => {
  const onOpenRoom = vi.fn();
  const now = () => Date.parse('2027-03-17T13:50:00Z');
  const devices = { check: vi.fn(async () => ({ ok: true, blocking: '', audioOnly: false, warning: '' })), release: vi.fn() };
  const { rerender } = render(
    <MeetingAgenda
      company="company-1"
      zone="America/New_York"
      occurrences={[occurrence()]}
      names={() => 'Owner'}
      onChanged={vi.fn()}
      onOpenRoom={onOpenRoom}
      now={now}
      prejoinDevices={devices}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Join' }));
  const join = await screen.findByRole('button', { name: 'Join meeting' });
  await waitFor(() => expect((join as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(join);
  await waitFor(() => expect(onOpenRoom).toHaveBeenCalledWith('room-1'));
  const paths = api.calls.map((c) => c.path);
  expect(paths.indexOf('/companies/company-1/meetings/meet-1/lobby/join')).toBeLessThan(paths.indexOf('/companies/company-1/meetings/meet-1/start'));
  expect(api.calls.find((c) => c.path.endsWith('/start'))).toMatchObject({ body: { occurrenceId: 'occ-1', callKind: 'video' } });
  expect(devices.release).toHaveBeenCalled();
  rerender(
    <MeetingAgenda
      company="company-1"
      zone="America/New_York"
      occurrences={[occurrence({ state: 'cancelled' })]}
      names={() => 'Owner'}
      onChanged={vi.fn()}
      onOpenRoom={onOpenRoom}
      now={now}
    />,
  );
  expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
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
