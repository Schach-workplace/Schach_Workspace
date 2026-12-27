// @vitest-environment happy-dom
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

let remote: unknown[] = [];
// T029: the props LiveKitRoom was last rendered with.
let roomProps: Record<string, any> = {};
// A minimal room event emitter for the T028 lifecycle reporter.
const room = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const disconnect = vi.fn().mockResolvedValue(undefined);
  return {
    disconnect,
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
      disconnect.mockClear();
    },
  };
});
vi.mock('@livekit/components-react', () => ({
  LiveKitRoom: (props: { children: unknown; onConnected?: () => void }) => {
    roomProps = props;
    useEffect(() => props.onConnected?.(), []);
    return props.children;
  },
  GridLayout: () => null,
  ParticipantTile: () => null,
  useTracks: () => [],
  RoomAudioRenderer: () => null,
  ControlBar: () => null,
  useLocalParticipant: () => ({ localParticipant: {} }),
  useLocalParticipantPermissions: () => undefined,
  useRemoteParticipants: () => remote,
  useIsMuted: () => false,
  useTrackRefContext: () => ({}),
  isTrackReference: () => true,
  useMaybeRoomContext: () => room,
}));

import { ApiError } from '../data/api';
import { CALL_DISCONNECT_REASON } from '../../../shared/communication/callReconnect';
import CallRoom from './CallRoom';
import * as workspaceStore from '../store';
import { useWebCallActive } from './callPresence';

afterEach(() => {
  cleanup();
  remote = [];
  room.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

it('keeps Escape from hanging up and reports when the other person ends a voice call', async () => {
  const onClose = vi.fn();
  const endCall = vi.fn();
  render(<CallRoom connection={connection} name="Alice" userId="carol" onClose={onClose} endCall={endCall} />);
  const dialog = await screen.findByRole('dialog', { name: 'Voice call' });
  expect(screen.getByRole('group', { name: 'In-call controls' })).toBeTruthy();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(onClose).not.toHaveBeenCalled();
  act(() => roomProps.onDisconnected(CALL_DISCONNECT_REASON.ROOM_DELETED));
  expect(onClose).toHaveBeenCalledExactlyOnceWith('ended');
  expect(endCall).not.toHaveBeenCalled();
});

it.each([
  ['audio', false, 'Voice call'],
  ['video', false, 'Video call'],
  ['audio', true, 'Group voice call'],
  ['video', true, 'Group video call'],
] as const)('uses the Connect %s layout (group=%s)', async (kind, groupCall, title) => {
  remote = [{ identity: 'remote-device', name: 'Alice', isActive: true, isMicrophoneEnabled: true }];
  render(<CallRoom connection={{ ...connection, call: { ...call, kind } }} groupCall={groupCall}
    name={groupCall ? 'Team coordination' : 'Alice'} userId="bob" onClose={vi.fn()} endCall={vi.fn()} />);
  const dialog = await screen.findByRole('dialog', { name: title });
  expect(dialog.classList.contains('connect-conversation-call')).toBe(true);
  expect(dialog.classList.contains('connect-group-call')).toBe(groupCall);
  if (kind === 'audio') expect(screen.getByRole('region', { name: 'Voice call participants' })).toBeTruthy();
  else expect(screen.getByRole('group', { name: 'Call video feeds' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'More call tools' }));
  expect(screen.getByRole('group', { name: 'More call tools' })).toBeTruthy();
  expect(roomProps.connect).toBe(true);
  expect(room.disconnect).not.toHaveBeenCalled();
});

it('lets a group host leave personally or confirm ending for everyone', async () => {
  remote = [{ identity: 'alice', name: 'Alice', isActive: true }];
  const endCall = vi.fn(), onClose = vi.fn();
  render(<CallRoom connection={connection} groupCall name="Team" userId="bob" onClose={onClose} endCall={endCall} />);
  await screen.findByRole('dialog', { name: 'Group voice call' });
  fireEvent.click(screen.getByRole('button', { name: 'More call tools' }));
  const end = screen.getByRole('button', { name: 'End call for everyone' });
  fireEvent.click(end);
  fireEvent.click(within(screen.getByRole('dialog', { name: 'End call for everyone?' })).getByRole('button', { name: 'Cancel' }));
  expect(endCall).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Leave call' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Leave call?' })).getByRole('button', { name: 'Leave call' }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(endCall).not.toHaveBeenCalled();
});

it('offers a group member only personal leave and an unanswered group caller only cancel', async () => {
  const { rerender } = render(<CallRoom connection={{ ...connection, canEnd: false }} groupCall name="Team" userId="carol" onClose={vi.fn()} endCall={vi.fn()} />);
  await screen.findByRole('dialog', { name: 'Group voice call' });
  expect(screen.getByRole('button', { name: 'Leave call' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'End call for everyone' })).toBeNull();
  rerender(<CallRoom connection={connection} groupCall name="Team" userId="bob" onClose={vi.fn()} endCall={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Cancel call' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Leave call' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'End call for everyone' })).toBeNull();
});

it('puts Leave in the meeting controls and keeps End meeting as a separate host action', async () => {
  const onClose = vi.fn();
  const endCall = vi.fn().mockResolvedValue({});
  const meetingConnection = {
    ...connection,
    call: { ...call, kind: 'video' },
    meeting: { meetingId: 'meeting', occurrenceId: 'occurrence', publishSources: ['microphone', 'camera'] },
    canEnd: true,
  };
  render(
    <CallRoom connection={meetingConnection} name="Planning review" userId="bob" onClose={onClose} endCall={endCall} />,
  );
  const dialog = await screen.findByRole('dialog', { name: 'Video meeting' });
  expect(dialog.classList.contains('connect-meeting-call')).toBe(true);
  expect(screen.getByText('Workspace', { exact: true })).toBeTruthy();
  expect(screen.getByText('Waiting for others')).toBeTruthy();
  expect(screen.getByText('You’re the first one here.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Gallery view' })).toBeTruthy();
  const controls = screen.getByRole('group', { name: 'In-call controls' });
  const leave = screen.getByRole('button', { name: 'Leave meeting' });
  // Ending for everybody is never beside my own way out: it stands under More, as the last one
  expect(screen.queryByRole('button', { name: 'End meeting for everyone' })).toBeNull();
  const more = screen.getByRole('button', { name: 'More meeting tools' });
  fireEvent.click(more);
  const end = screen.getByRole('button', { name: 'End meeting for everyone' });
  expect(controls.contains(leave)).toBe(true);
  expect(within(controls).getAllByRole('button').at(-1)).toBe(leave);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(onClose).not.toHaveBeenCalled();
  expect(roomProps.connect).toBe(true);
  fireEvent.click(end);
  const endDialog = await screen.findByRole('dialog', { name: 'End meeting for everyone?' });
  fireEvent.click(within(endDialog).getByRole('button', { name: 'Cancel' }));
  expect(endCall).not.toHaveBeenCalled();
  fireEvent.click(leave);
  const leaveDialog = await screen.findByRole('dialog', { name: 'Leave meeting?' });
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(within(leaveDialog).getByRole('button', { name: 'Leave meeting' }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(endCall).not.toHaveBeenCalled();
});

it('uses the scoped company name and its approved logo in the meeting header', async () => {
  const company = { id: 'karo', name: 'KaroTrip', slug: 'karo', industry: '', timezone: 'UTC', color: '#000000', logoId: 'logo-karo', createdAt: '', currency: 'INR', fiscalYearStartMonth: 1, companyPermissionEpoch: 1 };
  const useCompany = vi.spyOn(workspaceStore, 'useWorkspaceCompany').mockReturnValue(company);
  try {
    render(<CallRoom company="karo" connection={{ ...connection, call: { ...call, kind: 'video' }, meeting: { meetingId: 'meeting', occurrenceId: 'occurrence' } }}
      name="Planning review" userId="bob" onClose={vi.fn()} endCall={vi.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'Video meeting' });
    expect(screen.getByText('KaroTrip')).toBeTruthy();
    expect(dialog.querySelector('.meeting-brand img')?.getAttribute('src')).toContain('logo-karo');
    expect(useCompany).toHaveBeenCalledWith('karo');
  } finally {
    useCompany.mockRestore();
  }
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
  remote = [{ identity: 'alice', isActive: false }];
  const props = {
    connection,
    name: 'Alice',
    userId: 'bob',
    onClose: () => {},
    endCall: async () => ({}),
  };
  const { rerender } = render(<CallRoom {...props} />);
  await screen.findByRole('button', { name: 'End call for everyone' });
  // Signaling alone does not establish a connection.
  expect(screen.getByRole('status').textContent).toBe('Connecting…');
  remote = [{ identity: 'alice', isActive: true }];
  rerender(<CallRoom {...props} />);
  expect(screen.getByRole('status').textContent).toBe('In call');
  // T029: connected only once remote media arrives (QA-029-02).
  act(() => room.emit('trackSubscribed', { kind: 'audio' }, { kind: 'audio' }));
  expect(screen.getByRole('status').textContent).toBe('Connected');
  remote = [];
  rerender(<CallRoom {...props} name="Alice again" />);
  expect(screen.getByRole('button', { name: 'End call for everyone' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cancel call' })).toBeNull();
});

it('never shows ringing to someone who joined another person’s call', async () => {
  const endCall = vi.fn();
  const onClose = vi.fn();
  render(
    <CallRoom
      connection={{ ...connection, canEnd: false }}
      name="Alice"
      userId="carol"
      onClose={onClose}
      endCall={endCall}
    />,
  );
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Connecting…'));
  act(() => room.emit('trackSubscribed', { kind: 'audio' }, { kind: 'audio' }));
  expect(screen.getByRole('status').textContent).toBe('Connected');
  expect(screen.queryByRole('button', { name: /Cancel call|End call for everyone/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'End call' }));
  const confirm = screen.getByRole('dialog', { name: 'End call?' });
  fireEvent.click(within(confirm).getByRole('button', { name: 'End call' }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(endCall).not.toHaveBeenCalled();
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
      connection={{ ...connection, canEnd: false, deviceId: 'dev-1', participant: { reservationId: 'rsv-1' } }}
      name="Alice"
      userId="carol"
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
  fireEvent.click(screen.getByRole('button', { name: 'End call' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'End call?' })).getByRole('button', { name: 'End call' }));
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
    <CallRoom connection={{ ...connection, canEnd: false }} name="Alice" userId="carol" onClose={vi.fn()} endCall={vi.fn()} report={report} />,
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
  expect(room.disconnect).toHaveBeenCalledTimes(1);
  const [, body, options] = report.mock.calls[1] as unknown as [string, { seq: number; event: string; reason: string }, { keepalive?: boolean }];
  expect([body.seq, body.event, body.reason, options.keepalive]).toEqual([2, 'left', 'app_closed', true]);
  release({});
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(report).toHaveBeenCalledTimes(2);
});

it.each([false, true])('keeps video media and the reservation on background and cached page events (meeting=%s)', async (meeting) => {
  const report = vi.fn().mockResolvedValue({});
  const onClose = vi.fn();
  const visibility = vi.spyOn(document, 'visibilityState', 'get');
  render(
    <CallRoom
      connection={{
        ...connection,
        call: { ...call, kind: 'video' },
        canEnd: false,
        deviceId: 'dev-1',
        participant: { reservationId: 'rsv-1' },
        ...(meeting ? { meeting: { meetingId: 'meeting', occurrenceId: 'occurrence' } } : {}),
      }}
      name="Alice"
      userId="carol"
      onClose={onClose}
      endCall={vi.fn()}
      report={report}
    />,
  );
  await screen.findByRole('dialog', { name: meeting ? 'Video meeting' : 'Video call' });
  act(() => room.emit('localTrackPublished'));
  await waitFor(() => expect(report).toHaveBeenCalledTimes(1));
  act(() => {
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    visibility.mockReturnValue('visible');
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  expect(roomProps.connect).toBe(true);
  expect(roomProps.options.disconnectOnPageLeave).toBe(false);
  expect(room.disconnect).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  act(() => {
    room.emit('reconnecting');
    room.emit('reconnected');
  });
  fireEvent.click(screen.getByRole('button', { name: meeting ? 'Leave meeting' : 'Leave call' }));
  if (meeting) fireEvent.click(within(screen.getByRole('dialog', { name: 'Leave meeting?' })).getByRole('button', { name: 'Leave meeting' }));
  await waitFor(() => expect(report).toHaveBeenCalledTimes(4));
  expect(report.mock.calls.map(([, body]) => `${body.seq}:${body.event}:${body.reason}`)).toEqual([
    '1:media_active:',
    '2:reconnecting:network_lost',
    '3:media_active:',
    '4:left:user_left',
  ]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it.each([false, true])('recovers an SDK freeze disconnect only after foreground and network return (meeting=%s)', async (meeting) => {
  const report = vi.fn().mockResolvedValue({});
  const onClose = vi.fn();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  const initial = {
    ...connection,
    call: { ...call, kind: 'video' },
    canEnd: false,
    ...(meeting ? { meeting: { meetingId: 'meeting', occurrenceId: 'occurrence' } } : {
      deviceId: 'dev-1', participant: { reservationId: 'rsv-1' },
    }),
  };
  const join = vi.fn().mockResolvedValue({ ...initial, token: 'fresh' });
  render(
    <CallRoom
      connection={initial}
      name="Alice"
      userId="carol"
      onClose={onClose}
      endCall={vi.fn()}
      report={report}
      {...(meeting ? { rejoin: join } : { renew: join })}
    />,
  );
  await screen.findByRole('dialog', { name: meeting ? 'Video meeting' : 'Video call' });
  act(() => {
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('freeze'));
    roomProps.onDisconnected(CALL_DISCONNECT_REASON.CLIENT_INITIATED);
  });
  expect(roomProps.connect).toBe(false);
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 600)));
  expect(join).not.toHaveBeenCalled();
  act(() => {
    network.mockReturnValue(false);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(join).not.toHaveBeenCalled();
  act(() => {
    network.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
  });
  await waitFor(() => expect(roomProps.token).toBe('fresh'));
  expect(roomProps.connect).toBe(true);
  expect(join).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  expect(report.mock.calls.filter(([, body]) => body.event === 'left')).toHaveLength(0);
});

it.each([401, 403, 404, 410, 200])('rechecks active meeting access on foreground return, survives a transient server failure and closes on a terminal HTTP %i response', async (status) => {
  const report = vi.fn().mockResolvedValue({});
  const onClose = vi.fn();
  const read = vi.fn<() => Promise<Response>>().mockResolvedValueOnce(Response.json({ call })).mockResolvedValueOnce(
    new Response('{}', { status: 503 }),
  ).mockResolvedValueOnce(status === 200 ? Response.json({ call: { ...call, phase: 'ended' } }) : new Response('{}', { status }));
  vi.stubGlobal('fetch', vi.fn(async (url: unknown) => String(url).endsWith('/calls/call') ? read() : Response.json({})));
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const { unmount } = render(
    <CallRoom
      company="co"
      connection={{
        ...connection,
        call: { ...call, kind: 'video' },
        canEnd: false,
        deviceId: 'dev-1',
        participant: { reservationId: 'rsv-1' },
        meeting: { meetingId: 'meeting', occurrenceId: 'occurrence' },
      }}
      name="Planning review"
      userId="carol"
      onClose={onClose}
      endCall={vi.fn()}
      report={report}
    />,
  );
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  await act(async () => room.emit('localTrackPublished'));
  const hide = () => {
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const show = () => {
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
  };
  await act(async () => hide());
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => show());
  expect(read).toHaveBeenCalledTimes(2);
  expect(roomProps.connect).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => {
    hide();
    visibility.mockReturnValue('visible');
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  });
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  if (status === 410 || status === 200) expect(onClose).toHaveBeenCalledWith('ended');
  else expect(onClose).toHaveBeenCalledWith();
  unmount();
  await act(async () => {});
  expect(report.mock.calls.filter(([, body]) => body.event === 'left')).toHaveLength(0);
});

// The app offers Present instead only when the server knows who presents.
it('tells the server in a meeting too who presents, and offers Present instead', async () => {
  let presenterId = '';
  const asked = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: RequestInit) => {
    if (String(url).endsWith('/calls/call/present')) {
      asked(JSON.parse(String(init?.body)));
      return Response.json({ presenterId: 'carol' });
    }
    return String(url).endsWith('/calls/call')
      ? Response.json({ call: { ...call, kind: 'video' }, can: { present: true }, publish: { sources: ['microphone', 'camera', 'screen_share'] }, presenterId })
      : Response.json({});
  }));
  const page = () => (
    <CallRoom
      company="co"
      connection={{ ...connection, call: { ...call, kind: 'video' }, meeting: { meetingId: 'meeting', occurrenceId: 'occurrence' } }}
      name="Planning review"
      userId="carol"
      onClose={vi.fn()}
      endCall={vi.fn()}
      report={vi.fn()}
    />
  );
  const first = render(page());
  await act(async () => roomProps.onConnected?.());
  await act(async () => {});
  await act(async () => room.emit('localTrackPublished', { source: 'screen_share' }));
  expect(asked).toHaveBeenCalledExactlyOnceWith({ action: 'start' });
  first.unmount();

  presenterId = 'asha';
  render(page());
  await act(async () => roomProps.onConnected?.());
  expect(await screen.findByRole('button', { name: 'Present instead' })).toBeTruthy();
});

// T029.01/.03: the grant's ICE routes and the adaptive, audio-first room setup.
it('joins audio first with adaptive stream and the grant relay routes; dynacast and codec preference off by default', () => {
  const rtc = {
    iceServers: [{ urls: ['turns:turn.example.test:443?transport=tcp'], username: '1:grant_x', credential: 'c' }],
    iceTransportPolicy: 'relay',
  };
  render(
    <CallRoom
      connection={{ ...connection, call: { ...call, kind: 'video' }, rtc }}
      name="Alice"
      userId="carol"
      onClose={() => {}}
      endCall={async () => ({})}
    />,
  );
  expect(roomProps.video).toBe(false);
  expect(roomProps.audio).toBe(true);
  expect(roomProps.options).toMatchObject({ adaptiveStream: true, dynacast: false });
  // LiveKit's simulcast and codec defaults apply.
  expect(roomProps.options.publishDefaults).not.toHaveProperty('simulcast');
  expect(roomProps.options.publishDefaults).not.toHaveProperty('videoCodec');
  expect(roomProps.connectOptions.rtcConfig).toEqual({ iceServers: rtc.iceServers, iceTransportPolicy: 'relay' });
});

it('turns dynacast on only when the server enables it', () => {
  render(
    <CallRoom
      connection={{ ...connection, call: { ...call, kind: 'video' }, rtc: { iceServers: [], media: { dynacast: true, codecPreference: false } } }}
      name="Alice"
      userId="carol"
      onClose={() => {}}
      endCall={async () => ({})}
    />,
  );
  expect(roomProps.options.dynacast).toBe(true);
});

it('keeps LiveKit ICE servers when the grant carries none (older server)', () => {
  render(<CallRoom connection={connection} name="Alice" userId="carol" onClose={() => {}} endCall={async () => ({})} />);
  expect(roomProps.connectOptions.rtcConfig).toBeUndefined();
  expect(roomProps.options.dynacast).toBe(false);
});

it('shows the prejoin audio-only notice', () => {
  render(
    <CallRoom
      connection={{ ...connection, prejoin: { audioOnly: true, warning: 'No camera was found, so you joined with audio only.' } }}
      name="Alice"
      userId="carol"
      onClose={() => {}}
      endCall={async () => ({})}
    />,
  );
  expect(screen.getByText('No camera was found, so you joined with audio only.')).toBeTruthy();
});

// QA-029-02: a media path that never connects is an actionable failure, is
// reported as connectivity_failed and never reads as connected.
it('turns a connection failure into an actionable message and keeps it on screen', async () => {
  const report = vi.fn().mockResolvedValue({});
  const onClose = vi.fn();
  render(
    <CallRoom
      connection={{ ...connection, deviceId: 'dev', participant: { reservationId: 'rsv' } }}
      name="Alice"
      userId="carol"
      onClose={onClose}
      endCall={async () => ({})}
      report={report}
    />,
  );
  act(() =>
    roomProps.onError(Object.assign(new Error('could not establish pc connection'), { name: 'ConnectionError' })),
  );
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/network seems to block calls/));
  expect(screen.getByRole('status').textContent).toBe('Could not connect');
  // The failed room is disconnected (no half-open media while the message shows).
  expect(roomProps.connect).toBe(false);
  await waitFor(() =>
    // T028's report transport passes its options (keepalive) as a third argument.
    expect(report).toHaveBeenCalledWith('call', expect.objectContaining({ event: 'left', reason: 'connectivity_failed' }), {}),
  );
  act(() => roomProps.onDisconnected());
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Leave call' }));
  expect(onClose).toHaveBeenCalled();
  expect(report.mock.calls.filter(([, body]) => body.event === 'left')).toHaveLength(1);
});

// T032: the share control follows the grant's publish sources.
it('offers a screen share in a video call only when the grant allows it', async () => {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getDisplayMedia: () => Promise.resolve(), enumerateDevices: async () => [] },
  });
  const video = { ...call, kind: 'video' };
  const props = { name: 'Alice', userId: 'bob', onClose: () => {}, endCall: async () => ({}) };
  const { rerender } = render(
    <CallRoom {...props} connection={{ ...connection, call: video, publish: { sources: ['microphone', 'camera'] } }} />,
  );
  await screen.findByRole('button', { name: 'Audio and video settings' });
  expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
  rerender(
    <CallRoom
      {...props}
      connection={{ ...connection, call: video, publish: { sources: ['microphone', 'camera', 'screen_share'] } }}
    />,
  );
  expect(screen.getByRole('button', { name: 'Share screen' })).toBeTruthy();
  rerender(<CallRoom {...props} connection={connection} />);
  expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
});

// T033: a provider drop renews the grant on the same reservation and the
// room reconnects with it; the call stays open and nobody is re-invited.
it('renews the grant on the same reservation after a provider drop and reconnects with it', async () => {
  const report = vi.fn().mockResolvedValue({});
  const renew = vi.fn().mockResolvedValue({ ...connection, token: 'jwt-2', url: 'wss://rtc.test/2' });
  const onClose = vi.fn();
  render(
    <CallRoom
      connection={{ ...connection, deviceId: 'dev-1', participant: { reservationId: 'rsv-1' } }}
      name="Alice"
      userId="carol"
      onClose={onClose}
      endCall={vi.fn()}
      report={report}
      renew={renew}
    />,
  );
  await screen.findByRole('status');
  act(() => room.emit('localTrackPublished'));
  await waitFor(() => expect(report).toHaveBeenCalledTimes(1));
  act(() => roomProps.onDisconnected(9)); // SIGNAL_CLOSE
  await waitFor(() => expect(renew).toHaveBeenCalledWith('call', { deviceId: 'dev-1', reservationId: 'rsv-1', cause: 'signal_lost' }));
  await waitFor(() => expect(roomProps.token).toBe('jwt-2'));
  expect(roomProps.serverUrl).toBe('wss://rtc.test/2');
  expect(roomProps.connect).toBe(true);
  expect(screen.getByRole('status').textContent).toBe('Reconnecting…');
  act(() => roomProps.onConnected());
  act(() => room.emit('localTrackPublished'));
  await waitFor(() => expect(report).toHaveBeenCalledTimes(3));
  expect(report.mock.calls.map(([, body]) => `${body.seq}:${body.event}:${body.reservationId}`)).toEqual([
    '1:media_active:rsv-1',
    '2:reconnecting:rsv-1',
    '3:media_active:rsv-1',
  ]);
  expect(onClose).not.toHaveBeenCalled();
});

it('stays in the call when LiveKit itself said goodbye while it reconnected', async () => {
  const renew = vi.fn().mockResolvedValue({ ...connection, token: 'jwt-2' });
  const onClose = vi.fn();
  render(
    <CallRoom
      connection={{ ...connection, deviceId: 'dev-1', participant: { reservationId: 'rsv-1' } }}
      name="Alice"
      userId="carol"
      onClose={onClose}
      endCall={vi.fn()}
      report={vi.fn().mockResolvedValue({})}
      renew={renew}
    />,
  );
  await screen.findByRole('status');
  // Both come before the page is drawn again, as on a slow computer
  act(() => {
    room.emit('reconnecting');
    roomProps.onDisconnected(1); // CLIENT_INITIATED
  });
  await waitFor(() => expect(roomProps.token).toBe('jwt-2'));
  expect(renew).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
});

it('ends quietly when the call moved to another device', async () => {
  const report = vi.fn().mockResolvedValue({});
  const renew = vi.fn().mockRejectedValue(new ApiError('This call moved to another of your devices.', 410, 'handed_off'));
  const onClose = vi.fn();
  render(
    <CallRoom
      connection={{ ...connection, deviceId: 'dev-1', participant: { reservationId: 'rsv-1' } }}
      name="Alice"
      userId="carol"
      onClose={onClose}
      endCall={vi.fn()}
      report={report}
      renew={renew}
    />,
  );
  await screen.findByRole('status');
  act(() => roomProps.onDisconnected(4)); // PARTICIPANT_REMOVED
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('This call moved to your other device.'));
  expect(renew).toHaveBeenCalledWith('call', expect.objectContaining({ cause: 'removed' }));
  expect(roomProps.connect).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: /End call/ })).toBeNull();
  act(() => roomProps.onDisconnected(1));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalled();
  await act(async () => {});
  expect(report.mock.calls.filter(([, body]) => body.event === 'left')).toHaveLength(0);
});

it('leaves when the renewal is refused for good, and on a local disconnect without renewing', async () => {
  const renew = vi.fn().mockRejectedValue(new ApiError('This device was away too long.', 410, 'reconnect_expired'));
  const onClose = vi.fn();
  const onDisconnected = vi.fn();
  const props = {
    connection: { ...connection, deviceId: 'dev-1', participant: { reservationId: 'rsv-1' } },
    name: 'Alice',
    userId: 'carol',
    onClose,
    onDisconnected,
    endCall: vi.fn(),
    report: vi.fn().mockResolvedValue({}),
    renew,
  };
  const { unmount } = render(<CallRoom {...props} />);
  await screen.findByRole('status');
  act(() => roomProps.onDisconnected(15)); // MEDIA_FAILURE
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onDisconnected).toHaveBeenCalled();
  expect(renew).toHaveBeenCalledTimes(1);
  unmount();
  renew.mockClear();
  onClose.mockClear();
  render(<CallRoom {...props} />);
  await screen.findByRole('status');
  act(() => roomProps.onDisconnected(1)); // CLIENT_INITIATED
  expect(onClose).toHaveBeenCalled();
  expect(renew).not.toHaveBeenCalled();
});

// T033 fix 1: the server tells the person's own sockets that the call moved
// (realtime call_moved); the old device ends quietly at once, without
// waiting for the provider removal or a renewal answer.
it('ends quietly at once on a call_moved frame for another device under a newer epoch', async () => {
  const listeners = new Set<(m: { callId: string; deviceId: string; deviceEpoch: number }) => void>();
  let unsubscribed = 0;
  const moved = (listener: (m: { callId: string; deviceId: string; deviceEpoch: number }) => void) => {
    listeners.add(listener);
    return () => {
      unsubscribed++;
      listeners.delete(listener);
    };
  };
  const emit = (m: { callId: string; deviceId: string; deviceEpoch: number }) => {
    for (const l of [...listeners]) l(m);
  };
  const renew = vi.fn();
  const report = vi.fn().mockResolvedValue({});
  const onClose = vi.fn();
  const { unmount } = render(
    <CallRoom
      connection={{ ...connection, deviceId: 'dev-1', participant: { reservationId: 'rsv-1', deviceEpoch: 2 } }}
      name="Alice"
      userId="carol"
      onClose={onClose}
      endCall={vi.fn()}
      report={report}
      renew={renew}
      moved={moved}
    />,
  );
  await screen.findByRole('status');
  // Other calls, this device itself and older epochs change nothing.
  act(() => emit({ callId: 'other', deviceId: 'dev-2', deviceEpoch: 3 }));
  act(() => emit({ callId: 'call', deviceId: 'dev-1', deviceEpoch: 3 }));
  act(() => emit({ callId: 'call', deviceId: 'dev-2', deviceEpoch: 2 }));
  expect(roomProps.connect).toBe(true);
  act(() => emit({ callId: 'call', deviceId: 'dev-2', deviceEpoch: 3 }));
  expect(screen.getByRole('status').textContent).toBe('This call moved to your other device.');
  expect(roomProps.connect).toBe(false);
  expect(renew).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  act(() => roomProps.onDisconnected(4));
  expect(renew).not.toHaveBeenCalled();
  unmount();
  expect(unsubscribed).toBeGreaterThan(0);
  await act(async () => {});
  expect(report.mock.calls.filter(([, body]) => body.event === 'left')).toHaveLength(0);
});

// Batch 2b (T033 with T032/T034): a renewed grant is a fresh connection, and
// LiveKitRoom applies `audio`/`video` to it. It sends what the person was
// sending, and the room never reconnects with the replaced grant meanwhile.
it('keeps a muted microphone muted and a running camera on across a renewal', async () => {
  const report = vi.fn().mockResolvedValue({});
  let grant: (value: unknown) => void = () => {};
  const renew = vi.fn(() => new Promise((resolve) => (grant = resolve)));
  const me = { isLocal: true };
  render(
    <CallRoom
      connection={{ ...connection, call: { ...call, kind: 'video' }, deviceId: 'dev-1', participant: { reservationId: 'rsv-1' } }}
      name="Alice"
      userId="carol"
      onClose={vi.fn()}
      endCall={vi.fn()}
      report={report}
      renew={renew as never}
    />,
  );
  await screen.findByRole('status');
  expect([roomProps.audio, roomProps.video]).toEqual([true, false]);
  act(() => room.emit('localTrackPublished', { source: 'microphone' }, me));
  act(() => room.emit('localTrackPublished', { source: 'camera' }, me));
  act(() => room.emit('trackMuted', { source: 'microphone' }, me));
  act(() => roomProps.onDisconnected(9)); // SIGNAL_CLOSE
  // Until the renewal answers, the room stays disconnected: no render may
  // reconnect it with the old grant, and its late events are not new drops.
  expect(roomProps.connect).toBe(false);
  await waitFor(() => expect(renew).toHaveBeenCalledTimes(1));
  act(() => roomProps.onDisconnected(1));
  act(() => roomProps.onError(new Error('late')));
  expect(roomProps.connect).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => grant({ ...connection, token: 'jwt-2', url: 'wss://rtc.test/2' }));
  expect([roomProps.token, roomProps.connect, roomProps.audio, roomProps.video]).toEqual(['jwt-2', true, false, true]);
  // The renewed connection fails too: same drop, disconnected until the next grant.
  act(() => roomProps.onError(new Error('join failed')));
  expect(roomProps.connect).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
  await waitFor(() => expect(renew).toHaveBeenCalledTimes(2), { timeout: 3000 });
});

// A renewed connection publishes the microphone before it reports connected.
// A device that cannot be opened is not a failed join: the transport is fine.
it('keeps the renewed connection when only the microphone or camera fails on it', async () => {
  const renew = vi.fn().mockResolvedValue({ ...connection, token: 'jwt-2', url: 'wss://rtc.test/2' });
  render(
    <CallRoom
      connection={{ ...connection, deviceId: 'dev-1', participant: { reservationId: 'rsv-1' } }}
      name="Alice"
      userId="carol"
      onClose={vi.fn()}
      endCall={vi.fn()}
      report={vi.fn().mockResolvedValue({})}
      renew={renew as never}
    />,
  );
  await screen.findByRole('status');
  act(() => room.emit('localTrackPublished', { source: 'microphone' }, { isLocal: true }));
  act(() => roomProps.onDisconnected(9)); // SIGNAL_CLOSE
  await waitFor(() => expect(roomProps.token).toBe('jwt-2'), { timeout: 3000 });
  act(() => roomProps.onError(Object.assign(new Error('Could not start audio source'), { name: 'NotReadableError' })));
  expect(roomProps.connect).toBe(true);
  expect(renew).toHaveBeenCalledTimes(1);
  act(() => roomProps.onConnected());
  expect(roomProps.connect).toBe(true);
  expect(renew).toHaveBeenCalledTimes(1);
});

it('does not open the microphone by itself when push-to-talk is on during a renewal (T034)', async () => {
  const renew = vi.fn().mockResolvedValue({ ...connection, token: 'jwt-2', url: 'wss://rtc.test/2' });
  render(
    <CallRoom
      connection={{ ...connection, call: { ...call, mode: 'huddle' }, deviceId: 'dev-1', participant: { reservationId: 'rsv-1' } }}
      name="Room"
      userId="carol"
      onClose={vi.fn()}
      endCall={vi.fn()}
      report={vi.fn().mockResolvedValue({})}
      renew={renew}
    />,
  );
  fireEvent.click(await screen.findByRole('checkbox', { name: /Push to talk/ }));
  // Talking at the moment of the drop.
  act(() => room.emit('trackUnmuted', { source: 'microphone' }, { isLocal: true }));
  act(() => roomProps.onDisconnected(9));
  await waitFor(() => expect(roomProps.token).toBe('jwt-2'));
  expect(roomProps.audio).toBe(false);
});
