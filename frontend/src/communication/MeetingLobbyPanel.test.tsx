// @vitest-environment happy-dom
// T038 on web: one lobby for members and guests; the host admits, turns away,
// removes, locks and sets seats; others only see it.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const request = vi.fn();
vi.mock('../data/api', () => ({
  ApiError: class extends Error {
    constructor(
      message: string,
      public status: number,
      public code: string,
    ) {
      super(message);
    }
  },
  request: (...args: unknown[]) => request(...args),
}));

import { ApiError } from '../data/api';
import { MeetingLobbyPanel } from './MeetingLobbyPanel';
import { MeetingAdmissionPrompt } from './MeetingAdmissionPrompt';

const view = (canManage: boolean, locked = false) => ({
  lobby: { occurrenceId: 'o1', locked, lobbyMode: 'guests', capacity: 4, seatsTaken: 1, version: 2, canManage },
  you: { state: canManage ? 'host' : 'admitted', canRequest: true },
  entries: [
    { id: 'mlbe_1', kind: 'member', userId: 'u_alice', guest: false, state: 'admitted', version: 2 },
    { id: 'mlbe_2', kind: 'member', userId: 'u_peer', displayName: 'Peer', guest: false, state: 'waiting', version: 1 },
    { id: 'mgst_1', kind: 'guest', displayName: 'Sam', guest: true, state: 'waiting', version: 1 },
  ],
  pollAfterMs: 3000,
});
const names = (id: string) => ({ u_alice: 'Alice', u_peer: 'Peer' })[id] ?? 'Someone';

afterEach(() => {
  cleanup();
  request.mockReset();
});

it('shows waiting guests and members in the active call and submits versioned decisions', async () => {
  const admitted = new Set<string>();
  request.mockImplementation(async (path: string, options?: { method?: string }) => {
    if (options?.method === 'POST') {
      admitted.add(path.split('/').at(-2)!);
      return {};
    }
    const lobby = view(true);
    return { ...lobby, entries: lobby.entries.filter((entry) => !admitted.has(entry.id)) };
  });
  render(<MeetingAdmissionPrompt company="c1" meetingId="m1" occurrenceId="o1" />);
  const prompt = await screen.findByRole('region', { name: 'Meeting admission' });
  expect(screen.getByText('Sam')).toBeTruthy();
  expect(screen.getByText('Peer')).toBeTruthy();
  fireEvent.click(within(screen.getByText('Sam').closest('li')!).getByRole('button', { name: 'Approve' }));
  await waitFor(() => {
    expect(request).toHaveBeenCalledWith(
      '/companies/c1/meetings/m1/lobby/mgst_1/admit',
      expect.objectContaining({ method: 'POST', body: { expectedVersion: 1 } }),
    );
    expect(screen.queryByText('Sam')).toBeNull();
    expect(screen.getByText('Peer')).toBeTruthy();
  });
  fireEvent.click(within(prompt).getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith(
    '/companies/c1/meetings/m1/lobby/mlbe_2/admit',
    expect.objectContaining({ method: 'POST', body: { expectedVersion: 1 } }),
  ));
});

it('keeps the in-call admission prompt hidden when the server denies management', async () => {
  request.mockResolvedValue(view(false));
  render(<MeetingAdmissionPrompt company="c1" meetingId="m1" occurrenceId="o1" />);
  await waitFor(() => expect(request).toHaveBeenCalled());
  expect(screen.queryByRole('region', { name: 'Meeting admission' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
});

it('shows members and labelled guests, read-only for someone who is not the host', async () => {
  request.mockResolvedValue(view(false));
  render(<MeetingLobbyPanel company="c1" meetingId="m1" occurrenceId="o1" names={names} />);
  expect(await screen.findByLabelText('Peer, waiting')).toBeTruthy();
  expect(screen.getByLabelText('Sam (guest), waiting')).toBeTruthy();
  expect(screen.getByLabelText('Alice, admitted')).toBeTruthy();
  expect(screen.getByText('1 of 3 seats taken (one is held for the host)')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Lock meeting' })).toBeNull();
});

it('labels and validates the installation cap rather than allowing impossible seats', async () => {
  const initial = view(true);
  request.mockResolvedValue({ ...initial, lobby: { ...initial.lobby, capacity: 10, maxCapacity: 10 } });
  render(<MeetingLobbyPanel company="c1" meetingId="m1" occurrenceId="o1" names={names} />);
  const input = await screen.findByLabelText('Seats (2–10)') as HTMLInputElement;
  expect(input.max).toBe('10');
  fireEvent.change(input, { target: { value: '11' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save seats' }));
  expect((await screen.findByRole('alert')).textContent).toContain('2 to 10');
  expect(request.mock.calls.some((call) => call[0].endsWith('/settings'))).toBe(false);
  fireEvent.change(input, { target: { value: '8' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save seats' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/lobby/settings', { method: 'POST', body: { occurrenceId: 'o1', capacity: 8 } }));
});

it('lets the host admit (with the version), lock, and explains a full meeting', async () => {
  let locked = false;
  request.mockImplementation(async (path: string, options?: { method?: string; body?: Record<string, unknown> }) => {
    if (path.endsWith('/mgst_1/admit')) throw new ApiError('full', 409, 'meeting_full');
    if (path.endsWith('/lock')) {
      locked = options?.body?.locked === true;
      return view(true, locked);
    }
    if (options?.method === 'POST') return { entry: {} };
    return view(true, locked);
  });
  render(<MeetingLobbyPanel company="c1" meetingId="m1" occurrenceId="o1" names={names} />);
  const admits = await screen.findAllByRole('button', { name: 'Approve' });
  fireEvent.click(admits[0]);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/lobby/mlbe_2/admit', expect.objectContaining({ method: 'POST', body: { expectedVersion: 1 } })),
  );
  fireEvent.click((await screen.findAllByRole('button', { name: 'Approve' }))[1]);
  expect((await screen.findByRole('alert')).textContent).toMatch(/meeting is full/);
  fireEvent.click(screen.getByRole('button', { name: 'Lock meeting' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/lobby/lock', { method: 'POST', body: { occurrenceId: 'o1', locked: true } }),
  );
  expect(await screen.findByRole('button', { name: 'Unlock meeting' })).toBeTruthy();
  expect(screen.getByText('New participants can enter once the meeting is unlocked.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/lobby/mlbe_1/remove', expect.objectContaining({ method: 'POST', body: { expectedVersion: 2 } })),
  );
});
