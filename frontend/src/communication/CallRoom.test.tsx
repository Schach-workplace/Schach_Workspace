// @vitest-environment happy-dom
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

let remote: unknown[] = [];
// A minimal room event emitter for the T028 lifecycle reporter.
const room = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  return {
    on(event: string, fn: (...args: unknown[]) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
      return this;
    },
    off(event: string, fn: (...args: unknown[]) => void) {
      listeners.get(event)?.delete(fn);
      return this;
    },
    emit(event: string, ...args: unknown[]) {
      for (const fn of [...(listeners.get(event) ?? [])]) fn(...args);
    },
    reset() {
      listeners.clear();
    },
  };
});
vi.mock('@livekit/components-react', () => ({
  LiveKitRoom: ({ children, onConnected }: { children: unknown; onConnected?: () => void }) => {
    useEffect(() => onConnected?.(), []);
    return children;
  },
  GridLayout: () => null,
  ParticipantTile: () => null,
  useTracks: () => [],
  RoomAudioRenderer: () => null,
  ControlBar: () => null,
  useRemoteParticipants: () => remote,
  useIsMuted: () => false,
  useTrackRefContext: () => ({}),
  isTrackReference: () => true,
  useMaybeRoomContext: () => room,
}));

import { ApiError } from '../data/api';
import CallRoom from './CallRoom';
import { useWebCallActive } from './callPresence';

afterEach(() => {
  cleanup();
  remote = [];
  room.reset();
});

const call = { id: 'call', kind: 'audio', version: 3, state: 'active', createdBy: 'bob' };
const connection = { token: 'jwt', url: 'wss://rtc.test', call, canEnd: true };

function Presence() {
  return <p>{useWebCallActive() ? 'in a call' : 'idle'}</p>;
}

it('lets the caller cancel a call nobody has answered yet', async () => {
  const endCall = vi.fn().mockResolvedValue({ ok: true });
  const onClose = vi.fn();
  render(
    <CallRoom connection={connection} name="Alice" userId="bob" onClose={onClose} endCall={endCall} />,
  );
  expect((await screen.findByRole('status')).textContent).toBe('Ringing…');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel call' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(endCall).toHaveBeenCalledWith(call);
});

it.each([404, 409, 410])(
  'closes quietly when the call had already ended (HTTP %i)',
  async (status) => {
    const endCall = vi.fn().mockRejectedValue(new ApiError('Version conflict.', status, 'conflict'));
    const onClose = vi.fn();
    render(
      <CallRoom connection={connection} name="Alice" userId="bob" onClose={onClose} endCall={endCall} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel call' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  },
);

it('reports an end failure that is not about the call being gone', async () => {
  const endCall = vi.fn().mockRejectedValue(new ApiError('Cannot reach the server.', 0, 'network'));
  const onClose = vi.fn();
  render(
    <CallRoom connection={connection} name="Alice" userId="bob" onClose={onClose} endCall={endCall} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel call' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Cannot reach the server.');
  expect(onClose).not.toHaveBeenCalled();
});

it('stops calling it a cancel once someone has joined, even after they leave', async () => {
  remote = [{ identity: 'alice' }];
  const props = {
    connection,
    name: 'Alice',
    userId: 'bob',
    onClose: () => {},
    endCall: async () => ({}),
  };
  const { rerender } = render(<CallRoom {...props} />);
  await screen.findByRole('button', { name: 'End call for everyone' });
  expect(screen.getByRole('status').textContent).toBe('Connected');
  remote = [];
  rerender(<CallRoom {...props} name="Alice again" />);
  expect(screen.getByRole('button', { name: 'End call for everyone' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cancel call' })).toBeNull();
});

it('never shows ringing to someone who joined another person’s call', async () => {
  render(
    <CallRoom
      connection={{ ...connection, canEnd: false }}
      name="Alice"
      userId="carol"
      onClose={() => {}}
      endCall={async () => ({})}
    />,
  );
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Connected'));
  expect(screen.queryByRole('button', { name: /Cancel call|End call/ })).toBeNull();
});

it('marks this tab as in a call while the room is open', async () => {
  const { rerender } = render(
    <>
      <Presence />
      <CallRoom connection={connection} name="Alice" userId="bob" onClose={() => {}} endCall={async () => ({})} />
    </>,
  );
  expect(screen.getByText('in a call', { ignore: false })).toBeTruthy();
  rerender(<Presence />);
  expect(screen.getByText('idle')).toBeTruthy();
});

// T028.03: media-active, first remote audio/video and reconnects are reported
// for this device's reservation, in order; leaving is reported once.
it('reports the participant lifecycle of this device', async () => {
  const report = vi.fn().mockResolvedValue({});
  const onClose = vi.fn();
  render(
    <CallRoom
      connection={{ ...connection, deviceId: 'dev-1', participant: { reservationId: 'rsv-1' } }}
      name="Alice"
      userId="bob"
      onClose={onClose}
      endCall={vi.fn()}
      report={report}
    />,
  );
  await screen.findByRole('status');
  act(() => {
    room.emit('localTrackPublished');
    room.emit('trackSubscribed', { kind: 'audio' });
    room.emit('trackSubscribed', { kind: 'audio' });
    room.emit('trackSubscribed', { kind: 'video' });
    room.emit('reconnecting');
    room.emit('reconnected');
  });
  fireEvent.click(screen.getByRole('button', { name: 'Leave call' }));
  await waitFor(() => expect(report).toHaveBeenCalledTimes(6));
  expect(report.mock.calls.map(([id, body]) => `${id}:${body.seq}:${body.event}:${body.reason}`)).toEqual([
    'call:1:media_active:',
    'call:2:first_audio:',
    'call:3:first_video:',
    'call:4:reconnecting:network_lost',
    'call:5:media_active:',
    'call:6:left:user_left',
  ]);
  expect(report.mock.calls.every(([, body]) => body.reservationId === 'rsv-1' && body.deviceId === 'dev-1')).toBe(true);
  expect(onClose).toHaveBeenCalled();
});

it('does not report without a reservation (older server)', async () => {
  const report = vi.fn().mockResolvedValue({});
  render(
    <CallRoom connection={connection} name="Alice" userId="bob" onClose={vi.fn()} endCall={vi.fn()} report={report} />,
  );
  await screen.findByRole('status');
  act(() => room.emit('localTrackPublished'));
  fireEvent.click(screen.getByRole('button', { name: 'Leave call' }));
  expect(report).not.toHaveBeenCalled();
});

// Fix round 1: a listen-only (or microphone-denied) device that only receives
// still reports media_active, so the call becomes active and its reservation
// is not taken over while the person listens.
it('reports media_active for a device that only receives', async () => {
  const report = vi.fn().mockResolvedValue({});
  render(
    <CallRoom
      connection={{ ...connection, deviceId: 'dev-1', participant: { reservationId: 'rsv-1' } }}
      name="Alice"
      userId="bob"
      onClose={vi.fn()}
      endCall={vi.fn()}
      report={report}
    />,
  );
  await screen.findByRole('status');
  act(() => room.emit('trackSubscribed', { kind: 'audio' }));
  await waitFor(() => expect(report).toHaveBeenCalledTimes(2));
  expect(report.mock.calls.map(([, body]) => body.event)).toEqual(['media_active', 'first_audio']);
});

// Fix round 1: closing the tab sends the leave at once with fetch keepalive
// instead of waiting behind earlier reports or a timer.
it('reports the leave with keepalive when the tab closes', async () => {
  let release: (v: unknown) => void = () => {};
  const report = vi.fn((_id: string, body: { seq: number }) =>
    body.seq === 1 ? new Promise((resolve) => (release = resolve)) : Promise.resolve({}),
  );
  render(
    <CallRoom
      connection={{ ...connection, deviceId: 'dev-1', participant: { reservationId: 'rsv-1' } }}
      name="Alice"
      userId="bob"
      onClose={vi.fn()}
      endCall={vi.fn()}
      report={report}
    />,
  );
  await screen.findByRole('status');
  act(() => room.emit('localTrackPublished'));
  await waitFor(() => expect(report).toHaveBeenCalledTimes(1));
  act(() => {
    window.dispatchEvent(new Event('pagehide'));
  });
  expect(report).toHaveBeenCalledTimes(2);
  const [, body, options] = report.mock.calls[1] as unknown as [string, { seq: number; event: string; reason: string }, { keepalive?: boolean }];
  expect([body.seq, body.event, body.reason, options.keepalive]).toEqual([2, 'left', 'app_closed', true]);
  release({});
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(report).toHaveBeenCalledTimes(2);
});
