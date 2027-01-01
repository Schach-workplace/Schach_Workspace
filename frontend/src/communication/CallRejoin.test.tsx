// @vitest-environment happy-dom
// T039: a token refused because a host changed the person's permissions: the
// call screen gets a fresh one and joins again, muted, without asking.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type RoomProps = { token: string; audio: boolean; video: boolean; onDisconnected: (reason?: number) => void; onError: (e: Error) => void };
const rooms: RoomProps[] = [];
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  LiveKitRoom: (props: RoomProps & { children: unknown }) => {
    rooms.push(props);
    return <div data-testid="room">{props.children as never}</div>;
  },
  GridLayout: () => null,
  ParticipantTile: () => null,
  useTracks: () => [],
  RoomAudioRenderer: () => null,
  ControlBar: () => null,
  useRemoteParticipants: () => [],
  useLocalParticipant: () => ({ localParticipant: {}, isMicrophoneEnabled: false }),
  useMaybeRoomContext: () => undefined,
}));
// The in-call moderation bar is tested on its own (CallModerationBar.test.tsx).
const bars: { meetingId: string; occurrenceId: string; company: string }[] = [];
vi.mock('./CallModerationBar', () => ({
  CallModerationBar: (props: { meetingId: string; occurrenceId: string; company: string }) => {
    bars.push(props);
    return null;
  },
}));
vi.mock('../data/api', () => ({ request: vi.fn().mockResolvedValue({ id: 'device' }), ApiError: class extends Error {} }));
import Calls from './Calls';

Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({}) } });
const USER_REJECTED = 12;
const call = { id: 'call', kind: 'audio', version: 1, state: 'active' };
const meeting = (publishSources: string[]) => ({ meetingId: 'm', occurrenceId: 'o', publishSources });
const ALL = ['microphone', 'camera', 'screen_share', 'screen_share_audio'];
const last = () => rooms[rooms.length - 1];
let tokens: (() => unknown)[] = [];
const command = vi.fn(async (path: string, _body?: unknown) => {
  if (!path.endsWith('/token')) return { calls: [call] };
  const next = tokens.shift();
  if (!next) throw new Error('no more tokens');
  return next();
});
beforeEach(() => {
  rooms.length = 0;
  bars.length = 0;
  command.mockClear();
});
afterEach(cleanup);
const asked = () => command.mock.calls.filter(([path]) => path.endsWith('/token')).length;
async function join() {
  render(<Calls conversation="room" companyId="co" command={command as never} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Join audio call' }));
  await screen.findByTestId('room');
}
const token = (name: string, extra: object = {}) => () => ({ token: name, url: 'ws://localhost', call, canEnd: false, ...extra });

it('joins again by itself with the permissions it still has', async () => {
  tokens = [token('old', { meeting: meeting(ALL) }), token('fresh', { meeting: meeting(['camera']) })];
  await join();
  expect(last()).toMatchObject({ token: 'old', audio: true });
  // A meeting call shows the person's own moderation state (T039).
  expect(bars[bars.length - 1]).toMatchObject({ company: 'co', meetingId: 'm', occurrenceId: 'o' });
  act(() => {
    last().onDisconnected(USER_REJECTED);
    last().onError(new Error('{"error":{"code":"call_token_outdated"}}'));
  });
  // The fresh token replaces the grant in place (same reservation, like a
  // T033 renewal): a muted person is back in the call, muted.
  await waitFor(() => expect(last().token).toBe('fresh'));
  expect(last()).toMatchObject({ audio: false });
  expect(screen.queryByRole('alert')).toBeNull();
  // The same device asks again (the server keeps its reservation).
  expect(command.mock.calls.filter(([path]) => path.endsWith('/token')).map(([, body]) => body)).toEqual([
    { deviceId: 'device', lifecycleReports: true },
    { deviceId: 'device', lifecycleReports: true },
  ]);
  // A reconnect that is refused comes without a reason.
  tokens = [token('third', { meeting: meeting(ALL) })];
  act(() => last().onDisconnected(undefined));
  await waitFor(() => expect(last().token).toBe('third'));
});

it('closes when the fresh token is refused, when removed, and outside meetings', async () => {
  tokens = [
    token('old', { meeting: meeting(ALL) }),
    () => {
      throw new Error('A host removed you from this meeting.');
    },
  ];
  await join();
  act(() => last().onDisconnected(USER_REJECTED));
  await waitFor(() => expect(screen.queryByTestId('room')).toBeNull());
  expect((await screen.findByRole('alert')).textContent).toContain('A host removed you');
  cleanup();

  tokens = [token('old', { meeting: meeting(ALL) })];
  command.mockClear();
  await join();
  act(() => last().onDisconnected(4)); // Removed by the provider.
  await waitFor(() => expect(screen.queryByTestId('room')).toBeNull());
  expect(asked()).toBe(1);
  cleanup();

  tokens = [token('plain')];
  command.mockClear();
  await join();
  act(() => last().onDisconnected(undefined));
  await waitFor(() => expect(screen.queryByTestId('room')).toBeNull());
  expect(asked()).toBe(1);
});

it('does not reopen a call the person left while joining again', async () => {
  let release: (v: unknown) => void = () => {};
  tokens = [token('old', { meeting: meeting(ALL) }), () => new Promise((resolve) => (release = resolve))];
  await join();
  act(() => last().onDisconnected(USER_REJECTED));
  await waitFor(() => expect(asked()).toBe(2));
  fireEvent.click(screen.getByRole('button', { name: 'Leave meeting' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Leave meeting?' })).getByRole('button', { name: 'Leave meeting' }));
  await act(async () => release(token('late', { meeting: meeting(ALL) })()));
  expect(screen.queryByTestId('room')).toBeNull();
});

it('stops after three refusals in a row', async () => {
  tokens = ['1', '2', '3', '4'].map((name) => token(name, { meeting: meeting(ALL) }));
  await join();
  for (const name of ['2', '3', '4']) {
    act(() => last().onDisconnected(USER_REJECTED));
    await waitFor(() => expect(last().token).toBe(name));
  }
  act(() => last().onDisconnected(USER_REJECTED));
  await waitFor(() => expect(screen.queryByTestId('room')).toBeNull());
  expect(asked()).toBe(4);
});

it('gives LiveKit one error handler for the whole call', async () => {
  // LiveKitRoom connects again for a new handler, and that stops a repair of the link that is under way.
  tokens = [token('steady')];
  await join();
  const { onError } = last();
  const drawn = rooms.length;
  act(() => onError(new Error('Something broke')));
  expect(await screen.findByText('Something broke')).toBeTruthy();
  expect(rooms.length).toBeGreaterThan(drawn);
  expect(new Set(rooms.map((room) => room.onError))).toEqual(new Set([onError]));
});
