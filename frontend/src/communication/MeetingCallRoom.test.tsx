// @vitest-environment happy-dom
// T042: the call screen follows its person between the main room and the
// breakout rooms, keeps a muted microphone muted, and gives a host the room
// controls; an ordinary call asks for nothing new.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  mic: false,
  frames: [] as ((m: Record<string, string>) => void)[],
}));
vi.mock('@livekit/components-react', () => ({
  LiveKitRoom: ({ children, token, audio, onConnected, onDisconnected }: { children: unknown; token: string; audio: boolean; onConnected: () => void; onDisconnected: (reason?: number) => void }) => (
    <div data-testid="livekit" data-token={token} data-audio={String(audio)}>
      <button onClick={onConnected}>connected</button>
      <button onClick={() => onDisconnected(4)}>disconnected</button>
      <button onClick={() => onDisconnected(undefined)}>refused</button>
      {children as never}
    </div>
  ),
  GridLayout: () => null,
  ParticipantTile: () => null,
  RoomAudioRenderer: () => null,
  ControlBar: () => null,
  isTrackReference: () => false,
  useIsMuted: () => false,
  useLocalParticipantPermissions: () => undefined,
  useLocalParticipant: () => ({ isMicrophoneEnabled: h.mic, isCameraEnabled: false }),
  useRemoteParticipants: () => [],
  useTrackRefContext: () => ({}),
  useTracks: () => [],
  useMaybeRoomContext: () => undefined,
}));
// The in-call moderation bar is tested on its own (CallModerationBar.test.tsx).
vi.mock('./CallModerationBar', () => ({ CallModerationBar: () => null }));
vi.mock('./webDevice', () => ({ registerWebDevice: async () => 'device-1' }));
vi.mock('./realtime', () => ({
  acquireRealtime: () => ({
    connection: {
      onHint: () => () => undefined,
      onModeration: (l: (m: Record<string, string>) => void) => {
        h.frames.push(l);
        return () => (h.frames = h.frames.filter((x) => x !== l));
      },
    },
    release: () => undefined,
  }),
}));

import { ApiError } from '../data/api';
import MeetingCallRoom from './MeetingCallRoom';
import { joinCall, type CompanyRequest } from './joinCall';

const MAIN = { place: 'main', roomId: '', roomName: '', generation: 0, canReturn: false };
const ROOM = { place: 'room', roomId: 'r1', roomName: 'Blue', generation: 2, canReturn: true };
const view = (extra: Record<string, unknown> = {}) => ({
  meetingId: 'm1',
  occurrenceId: 'o1',
  callId: 'c1',
  state: 'open',
  generation: 1,
  version: 3,
  closesAt: null,
  serverTime: '2026-12-17T10:00:00Z',
  closeReason: '',
  canManage: false,
  me: MAIN,
  rooms: [],
  people: [],
  announcements: [],
  ...extra,
});
const call = { id: 'c1', kind: 'audio', version: 1, state: 'active' };
const meeting = (...publishSources: string[]) => ({ meetingId: 'm1', occurrenceId: 'o1', publishSources });
const BASE = '/meetings/m1/occurrences/o1/breakouts';
let state: Record<string, unknown>;
let sent: { path: string; body: unknown; method?: string }[];
let answers: Record<string, () => unknown>;
const request: CompanyRequest = async <T,>(path: string, body?: unknown, method?: string) => {
  if (method !== 'GET') sent.push({ path, body });
  if (path === '/calls/c1/breakouts' || (path === BASE && method === 'GET')) return state as T;
  if (answers[path]) return answers[path]() as T;
  throw new Error(`unexpected ${method} ${path}`);
};

async function start(onClose = vi.fn()) {
  const connection = await joinCall(request, 'me', 'c1');
  render(<MeetingCallRoom connection={connection} request={request} company="co" name="Weekly" userId="me" onClose={onClose} endCall={vi.fn()} />);
  await waitFor(() => expect(h.frames.length).toBe(1));
  return onClose;
}
const token = () => screen.getByTestId('livekit').getAttribute('data-token');
const frame = (action: string) => act(async () => h.frames.forEach((l) => l({ action, meetingId: 'm1', occurrenceId: 'o1', callId: 'c1' })));

beforeEach(() => {
  h.mic = false;
  h.frames = [];
  sent = [];
  state = view({ state: 'none' });
  answers = {
    '/calls/c1/token': () => ({ token: 'main-jwt', url: 'wss://main', call, canEnd: false, meeting: meeting('microphone') }),
    [`${BASE}/token`]: () => ({ token: 'room-jwt', url: 'wss://room', call, canEnd: false, meeting: meeting('microphone') }),
  };
});
afterEach(cleanup);

it('moves the place of another device here before it joins, and joins also when that place is gone', async () => {
  const extra = { lifecycleReports: true };
  const join = () => joinCall(request, 'me', 'c1', undefined, extra, true);
  answers['/calls/c1/handoff'] = () => ({});
  expect(await join()).toMatchObject({ token: 'main-jwt', deviceId: 'device-1' });
  expect(sent[0]).toEqual({ path: '/calls/c1/handoff', body: { deviceId: 'device-1', stage: true } });
  expect(sent[1].path).toBe('/calls/c1/token');
  answers['/calls/c1/handoff'] = () => { throw Object.assign(new Error('gone'), { code: 'handoff_unavailable' }); };
  expect(await join()).toMatchObject({ token: 'main-jwt' });
  answers['/calls/c1/handoff'] = () => { throw Object.assign(new Error('refused'), { code: 'forbidden' }); };
  await expect(join()).rejects.toThrow('refused');
});

it('moves with the host’s decision, stays muted, and comes back', async () => {
  const onClose = await start();
  expect(sent[0]).toEqual({ path: '/calls/c1/token', body: { deviceId: 'device-1', breakouts: true } });
  expect([token(), screen.getByTestId('livekit').getAttribute('data-audio')]).toEqual(['main-jwt', 'true']);
  fireEvent.click(screen.getByRole('button', { name: 'connected' }));
  state = view({ me: ROOM, rooms: [{ id: 'r1', name: 'Blue' }], announcements: [{ id: 'n', text: 'Wrap up', authorName: 'Hana' }] });
  // The server ends the main transport first: that is a move, not the end.
  fireEvent.click(screen.getByRole('button', { name: 'disconnected' }));
  await waitFor(() => expect(token()).toBe('room-jwt'));
  expect(onClose).not.toHaveBeenCalled();
  expect(sent.at(-1)).toEqual({ path: `${BASE}/token`, body: { deviceId: 'device-1', roomId: 'r1', generation: 2 } });
  expect(screen.getByTestId('livekit').getAttribute('data-audio')).toBe('false');
  expect(screen.getByText('Breakout room: Blue')).toBeTruthy();
  expect(screen.getByText(/Wrap up/)).toBeTruthy();
  // Return to main by the person's own choice.
  state = view();
  answers[`${BASE}/return`] = () => ({ changed: true, breakouts: view() });
  fireEvent.click(screen.getByRole('button', { name: 'Return to the main room' }));
  await waitFor(() => expect(token()).toBe('main-jwt'));
  expect(sent.find((s) => s.path.endsWith('/return'))?.body).toEqual({ generation: 2 });
  // Moved again by a frame alone, then the rooms close.
  state = view({ me: { ...ROOM, generation: 4 }, rooms: [{ id: 'r1', name: 'Blue' }] });
  await frame('breakout_moved');
  await waitFor(() => expect(token()).toBe('room-jwt'));
  state = view({ state: 'closed' });
  await frame('breakout_closed');
  await waitFor(() => expect(token()).toBe('main-jwt'));
  expect(onClose).not.toHaveBeenCalled();
});

it('closes when the call is over or ends without a move', async () => {
  const onClose = await start();
  state = view({ me: ROOM });
  answers[`${BASE}/token`] = () => {
    throw new ApiError('Gone.', 404, 'not_found');
  };
  await frame('breakout_moved');
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  cleanup();
  h.frames = [];
  state = view({ state: 'none' });
  const again = await start();
  fireEvent.click(screen.getByRole('button', { name: 'disconnected' }));
  await waitFor(() => expect(again).toHaveBeenCalledTimes(1));
});

it('keeps private notes through breakout moves and clears them on genuine departure', async () => {
  await start();
  const notes = () => {
    fireEvent.click(screen.getByRole('button', { name: 'More meeting tools' }));
    fireEvent.click(screen.getByRole('button', { name: 'My notes' }));
    return screen.getByRole('textbox', { name: 'Your meeting notes' }) as HTMLTextAreaElement;
  };
  fireEvent.change(notes(), { target: { value: 'My private decisions' } });
  state = view({ me: ROOM });
  await frame('breakout_moved');
  await waitFor(() => expect(token()).toBe('room-jwt'));
  expect(notes().value).toBe('My private decisions');
  state = view();
  await frame('breakout_closed');
  await waitFor(() => expect(token()).toBe('main-jwt'));
  expect(notes().value).toBe('My private decisions');
  expect((screen.getByRole('button', { name: 'Download notes' }) as HTMLButtonElement).disabled).toBe(false);
  cleanup();
  await start();
  expect(notes().value).toBe('');
});

it('gets a fresh token for the same room when the old one is refused, muted if the host muted', async () => {
  state = view({ me: ROOM });
  const onClose = await start();
  expect([token(), screen.getByTestId('livekit').getAttribute('data-audio')]).toEqual(['room-jwt', 'true']);
  // T039: the host muted the person after the token was issued.
  answers[`${BASE}/token`] = () => ({ token: 'muted-jwt', url: 'wss://room', call, canEnd: false, meeting: meeting() });
  fireEvent.click(screen.getByRole('button', { name: 'refused' }));
  await waitFor(() => expect(token()).toBe('muted-jwt'));
  expect(screen.getByTestId('livekit').getAttribute('data-audio')).toBe('false');
  expect(sent.filter((s) => s.path === '/calls/c1/token')).toEqual([]);
  expect(onClose).not.toHaveBeenCalled();
});

it('joins an ordinary call exactly as before', async () => {
  const ordinary: CompanyRequest = async <T,>(path: string, body?: unknown, method?: string) => {
    if (path.endsWith('/breakouts')) throw new ApiError('Not found.', 404, 'not_found');
    const { meeting: _, ...plain } = (await request<Record<string, unknown>>(path, body, method)) ?? {};
    return plain as T;
  };
  const connection = await joinCall(ordinary, 'me', 'c1');
  expect(sent).toEqual([{ path: '/calls/c1/token', body: { deviceId: 'device-1' } }]);
  const onClose = vi.fn();
  render(<MeetingCallRoom connection={connection} request={ordinary} company="co" name="DM" userId="me" onClose={onClose} endCall={vi.fn()} />);
  expect(h.frames.length).toBe(0);
  expect(screen.queryByText('Breakout rooms')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'disconnected' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('lets a host plan, open, move, announce and close', async () => {
  const people = [
    { kind: 'member', id: 'me', name: 'Hana', role: 'host', supported: true, inCall: true },
    { kind: 'member', id: 'ana', name: 'Ana', role: 'participant', supported: true, inCall: true },
    { kind: 'member', id: 'old', name: 'Olaf', role: 'participant', supported: false, inCall: true },
    { kind: 'guest', id: 'g', name: 'Sam', role: 'participant', supported: true, inCall: true },
  ];
  state = view({ state: 'none', version: 0, canManage: true, people });
  const rooms = [{ id: 'r1', name: 'Room 1' }, { id: 'r2', name: 'Room 2' }];
  const planned = view({ state: 'planned', version: 1, canManage: true, rooms, people: people.map((p) => (p.id === 'ana' || p.id === 'g' ? { ...p, roomId: 'r1' } : p)) });
  const open = view({ ...planned, state: 'open', version: 2, people: people.map((p) => (p.id === 'ana' ? { ...p, roomId: 'r1', inRoom: true, generation: 5 } : p)) });
  answers[BASE] = () => ({ changed: true, breakouts: (state = planned) });
  answers[`${BASE}/open`] = () => ({ changed: true, breakouts: (state = open), stayed: [{ kind: 'guest', id: 'g', reason: 'not_in_meeting' }] });
  for (const action of ['move', 'announce', 'close']) answers[`${BASE}/${action}`] = () => ({ changed: true, breakouts: open });
  await start();
  fireEvent.click(screen.getByRole('button', { name: 'More meeting tools' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Breakout rooms' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Split people evenly' }));
  expect((screen.getByRole('combobox', { name: /Olaf/ }) as HTMLSelectElement).value).toBe('-1');
  fireEvent.click(screen.getByRole('button', { name: 'Open rooms' }));
  await screen.findByText(/Still in the main room: Sam/);
  expect(sent.slice(1)).toEqual([
    { path: BASE, body: { expectedVersion: 0, rooms: [{ name: 'Room 1', people: [{ kind: 'member', id: 'ana' }, { kind: 'guest', id: 'g' }] }, { name: 'Room 2', people: [] }] } },
    { path: `${BASE}/open`, body: { expectedVersion: 1 } },
  ]);
  const where = screen.getByRole('list', { name: 'Where people are' });
  expect((within(where).getByRole('combobox', { name: /Olaf/ }) as HTMLSelectElement).disabled).toBe(true);
  fireEvent.change(within(where).getByRole('combobox', { name: /Ana/ }), { target: { value: 'r2' } });
  await waitFor(() => expect(sent.at(-1)).toEqual({ path: `${BASE}/move`, body: { kind: 'member', id: 'ana', roomId: 'r2', generation: 5 } }));
  fireEvent.change(await screen.findByLabelText('Announcement to every room'), { target: { value: ' Two minutes ' } });
  await waitFor(() => expect((screen.getByRole('button', { name: 'Send to all rooms' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Send to all rooms' }));
  await waitFor(() => expect(sent.at(-1)).toMatchObject({ path: `${BASE}/announce`, body: { generation: 1, text: 'Two minutes' } }));
  await waitFor(() => expect((screen.getByRole('button', { name: 'Close in 2 min' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Close in 2 min' }));
  await waitFor(() => expect(sent.at(-1)).toEqual({ path: `${BASE}/close`, body: { generation: 1, afterSeconds: 120 } }));
});

it('shows a participant no controls, and the countdown on the server’s clock', async () => {
  state = view({ me: ROOM, closesAt: '2026-12-17T10:01:05Z' });
  const connection = await joinCall(request, 'me', 'c1');
  render(<MeetingCallRoom connection={connection} request={request} company="co" name="Weekly" userId="me" onClose={vi.fn()} endCall={vi.fn()} />);
  expect((await screen.findByRole('timer')).textContent).toMatch(/Rooms close in 1:0[3-5]/);
  expect(screen.queryByText('Breakout rooms')).toBeNull();
  expect(token()).toBe('room-jwt');
});
