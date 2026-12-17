// @vitest-environment happy-dom
// T039: a token refused because a host changed the person's permissions: the
// call screen gets a fresh one and joins again, muted, without asking.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type RoomProps = { token: string; audio: boolean; video: boolean; onDisconnected: (reason?: number) => void; onError: (e: Error) => void };
const rooms: RoomProps[] = [];
vi.mock('@livekit/components-react', () => ({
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
}));
vi.mock('../data/api', () => ({ request: vi.fn().mockResolvedValue({ id: 'device' }), ApiError: class extends Error {} }));
import Calls from './Calls';

Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({}) } });
const USER_REJECTED = 12;
const call = { id: 'call', kind: 'video', version: 1, state: 'active' };
const meeting = (publishSources: string[]) => ({ meetingId: 'm', occurrenceId: 'o', publishSources });
const ALL = ['microphone', 'camera', 'screen_share', 'screen_share_audio'];
const last = () => rooms[rooms.length - 1];
let tokens: (() => unknown)[] = [];
const command = vi.fn(async (path: string) => {
  if (!path.endsWith('/token')) return { calls: [call] };
  const next = tokens.shift();
  if (!next) throw new Error('no more tokens');
  return next();
});
beforeEach(() => {
  rooms.length = 0;
  command.mockClear();
});
afterEach(cleanup);
const asked = () => command.mock.calls.filter(([path]) => path.endsWith('/token')).length;
async function join() {
  render(<Calls conversation="room" command={command as never} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Join video call' }));
  await screen.findByTestId('room');
}
const token = (name: string, extra: object = {}) => () => ({ token: name, url: 'ws://localhost', call, canEnd: false, ...extra });

it('joins again by itself with the permissions it still has', async () => {
  tokens = [token('old', { meeting: meeting(ALL) }), token('fresh', { meeting: meeting(['camera']) })];
  await join();
  expect(last()).toMatchObject({ token: 'old', audio: true, video: true });
  act(() => {
    last().onDisconnected(USER_REJECTED);
    last().onError(new Error('{"error":{"code":"call_token_outdated"}}'));
  });
  await waitFor(() => expect(last().token).toBe('fresh'));
  expect(last()).toMatchObject({ audio: false, video: true });
  expect(screen.queryByRole('alert')).toBeNull();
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
  fireEvent.click(screen.getByRole('button', { name: 'Leave call' }));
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
