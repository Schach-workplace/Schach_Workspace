// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PrejoinDevices } from '../../../shared/communication/meetingLobby';

const host = vi.hoisted(() => ({
  value: null as null | { active: boolean; open: (input: unknown) => boolean },
  open: vi.fn(() => true),
}));
const request = vi.hoisted(() => vi.fn());
vi.mock('./WorkspaceCallHost', () => ({ useWorkspaceCallHost: () => host.value }));
vi.mock('./realtime', () => ({ acquireRealtime: () => null }));
vi.mock('./webDevice', () => ({ registerWebDevice: async () => 'device-1' }));
vi.mock('../data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/api')>()),
  request: (...args: unknown[]) => request(...args),
}));
vi.mock('./MeetingCallRoom', () => ({ default: () => <div role="dialog" aria-label="Local media room" /> }));

import { MeetingJoinDialog } from './MeetingJoinDialog';

beforeEach(() => {
  host.open.mockReset().mockReturnValue(true);
  host.value = { active: false, open: host.open };
  request.mockReset().mockImplementation(async (path: string) => {
    if (path.includes('/lobby')) return {
      lobby: { occurrenceId: 'o1', locked: false, lobbyMode: 'everyone', capacity: 10, seatsTaken: 1, version: 1, canManage: false },
      you: { state: 'admitted', canRequest: true },
      entries: [],
      pollAfterMs: 3000,
    };
    if (path.endsWith('/start')) return { callId: 'call-1' };
    if (path.endsWith('/breakouts')) return null;
    if (path.endsWith('/token')) return {
      token: 'grant', url: 'wss://rtc.test', call: { id: 'call-1', kind: 'video', state: 'active', version: 1 },
      participant: { reservationId: 'rsv-1' },
    };
    throw new Error('unexpected ' + path);
  });
});
afterEach(cleanup);

function mount() {
  const onJoined = vi.fn();
  const onClose = vi.fn();
  const devices: PrejoinDevices = {
    check: async () => ({ ok: true, blocking: '', audioOnly: false, warning: '' }),
    release: vi.fn(),
  };
  render(<MeetingJoinDialog company="c1" userId="u1" conversationId="chat-1" meetingId="m1"
    occurrenceId="o1" title="Weekly sync" devices={devices} onJoined={onJoined} onClose={onClose} />);
  return { onJoined, onClose, devices };
}

it('transfers the admitted meeting to the workspace before closing private prejoin', async () => {
  const { onJoined, onClose } = mount();
  const button = await screen.findByRole('button', { name: 'Join now' });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
  await waitFor(() => expect(host.open).toHaveBeenCalledTimes(1));
  expect(host.open).toHaveBeenCalledWith({
    company: 'c1', userId: 'u1', conversationId: 'chat-1', name: 'Weekly sync',
    connection: expect.objectContaining({ token: 'grant', deviceId: 'device-1', prejoin: { audioOnly: false, warning: '' } }),
  });
  expect(onJoined).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(host.open.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
  expect(screen.queryByRole('dialog', { name: 'Local media room' })).toBeNull();
});

it('never opens the prejoin or requests a second meeting while the workspace has a call', () => {
  host.value = { active: true, open: host.open };
  const { devices } = mount();
  expect(screen.getByText('Leave your current call before joining another meeting.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Join now' })).toBeNull();
  expect(devices.release).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it('routes closing the dialog through waiting-lobby withdrawal', async () => {
  request.mockImplementation(async (path: string) => ({
    lobby: { occurrenceId: 'o1', locked: false, lobbyMode: 'everyone', capacity: 10, seatsTaken: 1, version: 1, canManage: false },
    you: { state: path.endsWith('/lobby/leave') ? 'left' : 'waiting', canRequest: true },
    entries: [],
    pollAfterMs: 3000,
  }));
  const { onClose } = mount();
  await screen.findByText(/The host will let you in/);
  fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(request).toHaveBeenCalledWith('/companies/c1/meetings/m1/lobby/leave', expect.objectContaining({ method: 'POST', body: { occurrenceId: 'o1' } }));
});
