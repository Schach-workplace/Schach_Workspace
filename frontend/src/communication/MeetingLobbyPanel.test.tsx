// @vitest-environment happy-dom
// T038 on web: one lobby for members and guests; the host admits, turns away,
// removes, locks and sets seats; others only see it.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    { id: 'mlbe_2', kind: 'member', userId: 'u_peer', guest: false, state: 'waiting', version: 1 },
    { id: 'mgst_1', kind: 'guest', displayName: 'Sam', guest: true, state: 'waiting', version: 1 },
  ],
  pollAfterMs: 3000,
});
const names = (id: string) => ({ u_alice: 'Alice', u_peer: 'Peer' })[id] ?? 'Someone';

afterEach(() => {
  cleanup();
  request.mockReset();
});

it('shows the in-call prompt only for the host and submits a versioned guest decision', async () => {
  let waiting = true;
  request.mockImplementation(async (_path: string, options?: { method?: string }) => {
    if (options?.method === 'POST') {
      waiting = false;
      return {};
    }
    const lobby = view(true);
    return { ...lobby, entries: lobby.entries.filter((entry) => waiting || !entry.guest) };
  });
  render(<MeetingAdmissionPrompt company="c1" meetingId="m1" occurrenceId="o1" />);
  expect(await screen.findByRole('region', { name: 'Guest admission' })).toBeTruthy();
  expect(screen.getByText('Sam')).toBeTruthy();
  expect(screen.queryByText('Peer')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Admit' }));
  await waitFor(() => {
    expect(request).toHaveBeenCalledWith(
      '/companies/c1/meetings/m1/lobby/mgst_1/admit',
      expect.objectContaining({ method: 'POST', body: { expectedVersion: 1 } }),
    );
    expect(screen.queryByRole('region', { name: 'Guest admission' })).toBeNull();
  });
});

it('keeps the in-call admission prompt hidden when the server denies management', async () => {
  request.mockResolvedValue(view(false));
  render(<MeetingAdmissionPrompt company="c1" meetingId="m1" occurrenceId="o1" />);
  await waitFor(() => expect(request).toHaveBeenCalled());
  expect(screen.queryByRole('region', { name: 'Guest admission' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Admit' })).toBeNull();
});

it('shows members and labelled guests, read-only for someone who is not the host', async () => {
  request.mockResolvedValue(view(false));
  render(<MeetingLobbyPanel company="c1" meetingId="m1" occurrenceId="o1" names={names} />);
  expect(await screen.findByLabelText('Peer, waiting')).toBeTruthy();
  expect(screen.getByLabelText('Sam (guest), waiting')).toBeTruthy();
  expect(screen.getByLabelText('Alice, admitted')).toBeTruthy();
  expect(screen.getByText('1 of 3 seats taken (one is held for the host)')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Admit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Lock meeting' })).toBeNull();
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
  const admits = await screen.findAllByRole('button', { name: 'Admit' });
  fireEvent.click(admits[0]);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/lobby/mlbe_2/admit', { method: 'POST', body: { expectedVersion: 1 } }),
  );
  fireEvent.click((await screen.findAllByRole('button', { name: 'Admit' }))[1]);
  expect((await screen.findByRole('alert')).textContent).toMatch(/meeting is full/);
  fireEvent.click(screen.getByRole('button', { name: 'Lock meeting' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/lobby/lock', { method: 'POST', body: { occurrenceId: 'o1', locked: true } }),
  );
  expect(await screen.findByRole('button', { name: 'Unlock meeting' })).toBeTruthy();
  expect(screen.getByText('New participants can enter once the meeting is unlocked.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/lobby/mlbe_1/remove', { method: 'POST', body: { expectedVersion: 2 } }),
  );
});
