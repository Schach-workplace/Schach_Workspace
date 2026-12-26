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

function mount(d: PrejoinDevices, onJoined = vi.fn(), onClose = vi.fn(), roomKind: 'video' | 'audio' = 'video') {
  render(
    <MeetingPrejoin
      company="c1"
      meetingId="m1"
      occurrenceId="o1"
      title="Weekly"
      onJoined={onJoined}
      onClose={onClose}
      devices={d}
      pollMs={20}
      roomKind={roomKind}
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
  await waitFor(() => expect(onJoined).toHaveBeenCalledWith({ callId: 'call-1', audioOnly: false, warning: '' }, expect.any(Function)));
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

it('releases a waiting preview on a terminal response and never starts the ended meeting', async () => {
  let ended = false;
  let state = 'none';
  const d = devices();
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/lobby/join')) { state = 'waiting'; return view(state); }
    if (ended) return { ...view('waiting'), you: { state: 'waiting', canRequest: false, endReason: 'ended' }, pollAfterMs: 0 };
    return view(state);
  });
  const joined = mount(d);
  const button = await screen.findByRole('button', { name: 'Join meeting' });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
  await screen.findByText(/The host will let you in/);
  ended = true;
  await screen.findByText('This meeting has ended.');
  expect(d.release).toHaveBeenCalled();
  expect(screen.queryByLabelText('Camera preview')).toBeNull();
  expect(screen.queryByLabelText('Microphone level')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Test again' })).toBeNull();
  expect(joined).not.toHaveBeenCalled();
});

it('withdraws a committed request when Cancel is pressed before its response is received', async () => {
  let receive: (value: unknown) => void = () => undefined;
  const pending = new Promise((resolve) => { receive = resolve; });
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/lobby/join')) return pending;
    if (path.endsWith('/lobby/leave')) return view('left');
    return view('none');
  });
  const close = vi.fn();
  const d = devices();
  mount(d, vi.fn(), close);
  const join = await screen.findByRole('button', { name: 'Join meeting' });
  await waitFor(() => expect((join as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(join);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(d.release).toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  receive(view('waiting'));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/lobby/leave', expect.objectContaining({ method: 'POST', body: { occurrenceId: 'o1' } }));
  expect(request.mock.calls.some(([p]) => String(p).endsWith('/start'))).toBe(false);
});

it('withdraws an in-flight waiting request even when navigation unmounts the prejoin', async () => {
  let receive: (value: unknown) => void = () => undefined;
  const pending = new Promise((resolve) => { receive = resolve; });
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/lobby/join')) return pending;
    if (path.endsWith('/lobby/leave')) return view('left');
    return view('none');
  });
  const d = devices();
  mount(d);
  const join = await screen.findByRole('button', { name: 'Join meeting' });
  await waitFor(() => expect((join as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(join);
  cleanup();
  expect(d.release).toHaveBeenCalled();
  receive(view('waiting'));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/lobby/leave', expect.objectContaining({ method: 'POST' })));
  expect(request.mock.calls.some(([p]) => String(p).endsWith('/start'))).toBe(false);
});

it('keeps closing retryable when the withdrawal request fails temporarily', async () => {
  let leaves = 0;
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/lobby/leave')) {
      if (++leaves === 1) throw new ApiError('Cannot leave now', 503, 'unavailable');
      return view('left');
    }
    return view('waiting');
  });
  const close = vi.fn();
  mount(devices(), vi.fn(), close);
  await screen.findByText(/The host will let you in/);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await screen.findByText('Cannot leave now');
  expect(close).not.toHaveBeenCalled();
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  await waitFor(() => expect((cancel as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(cancel);
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
});

it('recovers from a failed initial access check on Test again and clears stale error', async () => {
  let reads = 0;
  request.mockImplementation(async () => {
    if (++reads === 1) throw new ApiError('Temporary failure', 503, 'unavailable');
    if (reads === 2) return {};
    return view('admitted');
  });
  mount(devices());
  await screen.findByText('Temporary failure');
  fireEvent.click(screen.getByRole('button', { name: 'Test again' }));
  await screen.findByText('The lobby response could not be read. Retry.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry access' }));
  const button = await screen.findByRole('button', { name: 'Join now' });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(screen.queryByText('The lobby response could not be read. Retry.')).toBeNull();
});

it('releases devices and clears join actions after a final access denial', async () => {
  request.mockRejectedValue(new ApiError('Denied', 403, 'forbidden'));
  const d = devices();
  mount(d);
  await screen.findByText('Joining is no longer available for this meeting.');
  expect(d.release).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Retry access' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Join meeting' })).toBeNull();
});

it('closes a waiting lobby when the server has revoked access to both read and leave', async () => {
  let denied = false;
  request.mockImplementation(async (path: string) => {
    if (denied || path.endsWith('/lobby/leave')) throw new ApiError('Denied', 403, 'forbidden');
    return view('waiting');
  });
  const close = vi.fn();
  const d = devices();
  mount(d, vi.fn(), close);
  await screen.findByText(/The host will let you in/);
  denied = true;
  await screen.findByText('Joining is no longer available for this meeting.');
  expect(d.release).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('Denied')).toBeNull();
});

it('retries a failed access check when the browser comes back online', async () => {
  let online = false;
  request.mockImplementation(async () => {
    if (!online) throw new ApiError('Offline', 0, 'network');
    return view('admitted');
  });
  mount(devices());
  await screen.findByText('Offline');
  online = true;
  // "Offline" can stand on the page a moment before the page listens, so one early signal could get lost
  const button = await waitFor(() => {
    window.dispatchEvent(new Event('online'));
    return screen.getByRole('button', { name: 'Join now' });
  });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(screen.queryByText('Offline')).toBeNull();
});

it('does not replace a slow waiting-room poll before its admission decision arrives', async () => {
  let reads = 0;
  let admit: (value: unknown) => void = () => undefined;
  const pending = new Promise((resolve) => { admit = resolve; });
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/start')) return { callId: 'call-1' };
    if (++reads === 1) return view('waiting');
    return pending;
  });
  const joined = mount(devices());
  await screen.findByText(/The host will let you in/);
  await waitFor(() => expect(reads).toBe(2));
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(reads).toBe(2);
  admit(view('admitted'));
  await waitFor(() => expect(joined).toHaveBeenCalledTimes(1));
});

it('invalidates a released preview after a failed start and retests before retrying', async () => {
  let starts = 0;
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/start')) {
      if (++starts === 1) throw new ApiError('Temporary failure', 503, 'unavailable');
      return { callId: 'call-1' };
    }
    return view('host');
  });
  const d = devices();
  const joined = mount(d);
  const button = await screen.findByRole('button', { name: 'Join now' });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
  await screen.findByText('Temporary failure');
  expect(screen.queryByLabelText('Microphone level')).toBeNull();
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(d.release).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Test again' }));
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(d.check).toHaveBeenCalledTimes(2);
  fireEvent.click(button);
  await waitFor(() => expect(joined).toHaveBeenCalledTimes(1));
});

it('offers to move the meeting here when the person is in it on another device', async () => {
  request.mockImplementation(async (path: string) => (path.endsWith('/start') ? { callId: 'call-1' } : view('host')));
  const onJoined = vi.fn().mockRejectedValueOnce(new ApiError('This call was answered on another of your devices.', 409, 'answered_elsewhere'));
  const d = devices();
  mount(d, onJoined);
  const button = await screen.findByRole('button', { name: 'Join now' });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
  await screen.findByText('You are in this meeting on another device or in another tab.');
  expect(screen.queryByRole('alert')).toBeNull();
  const move = await screen.findByRole('button', { name: 'Move here' });
  // The microphone and the camera are checked again without a press on Test again
  await waitFor(() => expect((move as HTMLButtonElement).disabled).toBe(false));
  expect(d.check).toHaveBeenCalledTimes(2);
  fireEvent.click(move);
  await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(2));
  expect(onJoined.mock.calls.map(([join]) => join.moveHere)).toEqual([undefined, true]);
});

it('uses an audio-only prejoin and carries muted entry into the call', async () => {
  request.mockImplementation(async (path: string) => path.endsWith('/start') ? { callId: 'call-1' } : view('host'));
  const d = devices();
  const joined = mount(d, vi.fn(), vi.fn(), 'audio');
  const button = await screen.findByRole('button', { name: 'Join now' });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(d.check).toHaveBeenCalledWith('audio');
  expect(screen.queryByLabelText('Join with camera')).toBeNull();
  expect(screen.queryByText('Camera preview is off')).toBeNull();
  fireEvent.click(screen.getByLabelText('Join muted'));
  fireEvent.click(button);
  await waitFor(() => expect(joined).toHaveBeenCalledWith({ callId: 'call-1', audioOnly: true, warning: '', startMuted: true }, expect.any(Function)));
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
