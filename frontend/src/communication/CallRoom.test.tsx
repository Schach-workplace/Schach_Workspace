// @vitest-environment happy-dom
import { useEffect } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

let remote: unknown[] = [];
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
}));

import { ApiError } from '../data/api';
import CallRoom from './CallRoom';
import { useWebCallActive } from './callPresence';

afterEach(() => {
  cleanup();
  remote = [];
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
