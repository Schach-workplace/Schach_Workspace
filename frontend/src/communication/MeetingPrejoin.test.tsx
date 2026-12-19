// @vitest-environment happy-dom
// T038 on web: prejoin (device test through the PrejoinDevices seam) and the
// member's lobby: wait, then enter once the host admits; never start a call
// before the server says admitted; a blocked microphone blocks the join.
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
import { MeetingPrejoin } from './MeetingPrejoin';
import { webPrejoinDevices } from './prejoinDevices';
import type { PrejoinDevices, PrejoinResult } from '../../../shared/communication/meetingLobby';

const view = (you: string, locked = false) => ({
  lobby: { occurrenceId: 'o1', locked, lobbyMode: 'everyone', capacity: 10, seatsTaken: 1, version: 1, canManage: false },
  you: { state: you, canRequest: true },
  entries: [],
  pollAfterMs: 3000,
});

function devices(result: PrejoinResult = { ok: true, blocking: '', audioOnly: false, warning: '' }) {
  const release = vi.fn<() => void>();
  const d: PrejoinDevices = { check: vi.fn(async () => result), release, micLevel: () => 0.4 };
  return Object.assign(d, { release });
}

function mount(d: PrejoinDevices, onJoined = vi.fn()) {
  render(
    <MeetingPrejoin
      company="c1"
      meetingId="m1"
      occurrenceId="o1"
      title="Weekly"
      onJoined={onJoined}
      onClose={vi.fn()}
      devices={d}
      pollMs={20}
    />,
  );
  return onJoined;
}

afterEach(() => {
  cleanup();
  request.mockReset();
});

it('waits in the lobby, polls, and starts only once the host admitted', async () => {
  let state = 'none';
  request.mockImplementation(async (path: string, options?: { method?: string }) => {
    if (path.endsWith('/lobby/join')) {
      state = 'waiting';
      return view(state);
    }
    if (path.endsWith('/start')) {
      if (state !== 'admitted') throw new Error('started before admission');
      return { callId: 'call-1' };
    }
    if (options?.method === 'POST') return {};
    return view(state);
  });
  const d = devices();
  const onJoined = mount(d);
  const join = await screen.findByRole('button', { name: 'Join meeting' });
  await waitFor(() => expect((join as HTMLButtonElement).disabled).toBe(false));
  expect(screen.getByLabelText('Microphone level')).toBeTruthy();
  fireEvent.click(join);
  expect(await screen.findByText(/You are in the lobby/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Leave the lobby' })).toBeTruthy();
  expect(request.mock.calls.some(([p]) => String(p).endsWith('/start'))).toBe(false);
  state = 'admitted';
  await waitFor(() => expect(onJoined).toHaveBeenCalledWith({ callId: 'call-1', audioOnly: false, warning: '' }));
  expect(d.release).toHaveBeenCalled();
  expect(request.mock.calls.find(([p]) => String(p).endsWith('/start'))?.[1]).toMatchObject({ body: { occurrenceId: 'o1', callKind: 'video' } });
});

it('joins audio only when the camera is unavailable, and is blocked without a microphone', async () => {
  request.mockImplementation(async (path: string) => (path.endsWith('/start') ? { callId: 'c' } : view('admitted')));
  const onJoined = mount(devices({ ok: true, blocking: '', audioOnly: true, warning: 'No camera was found, so you will join with audio only.' }));
  expect(await screen.findByText(/No camera was found/)).toBeTruthy();
  const join = await screen.findByRole('button', { name: 'Join now' });
  await waitFor(() => expect((join as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(join);
  await waitFor(() => expect(onJoined).toHaveBeenCalled());
  expect(request.mock.calls.find(([p]) => String(p).endsWith('/start'))?.[1]).toMatchObject({ body: { callKind: 'video' } });
  cleanup();
  request.mockReset();
  request.mockImplementation(async () => view('none'));
  mount(devices({ ok: false, blocking: 'Microphone access is off for Workspace.', audioOnly: false, warning: '' }));
  expect(await screen.findByText('Microphone access is off for Workspace.')).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Join meeting' }) as HTMLButtonElement).disabled).toBe(true);
});

it('explains a locked or full meeting', async () => {
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/lobby/join')) throw new ApiError('locked', 409, 'meeting_locked');
    return view('none', true);
  });
  mount(devices());
  expect(await screen.findByText(/locked this meeting/)).toBeTruthy();
  const join = screen.getByRole('button', { name: 'Join meeting' });
  await waitFor(() => expect((join as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(join);
  expect((await screen.findByRole('alert')).textContent).toMatch(/Nobody new can join/);
});

it('web devices: a denied camera falls back to the microphone; a denied microphone blocks', async () => {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }], getAudioTracks: () => [] } as unknown as MediaStream;
  const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
  const camera = webPrejoinDevices({ getUserMedia: vi.fn(async (c: MediaStreamConstraints) => (c.video ? Promise.reject(denied) : stream)) }, true);
  expect(await camera.check('video')).toMatchObject({ ok: true, audioOnly: true });
  camera.release();
  expect(stop).toHaveBeenCalled();
  const mic = webPrejoinDevices({ getUserMedia: vi.fn(async () => Promise.reject(denied)) }, true);
  expect(await mic.check('video')).toMatchObject({ ok: false });
  expect(await webPrejoinDevices(undefined, true).check('audio')).toMatchObject({ ok: false });
  expect(await webPrejoinDevices({ getUserMedia: vi.fn() }, false).check('audio')).toMatchObject({ ok: false });
});
