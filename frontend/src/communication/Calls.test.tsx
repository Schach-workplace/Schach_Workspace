// @vitest-environment happy-dom
import React from "react";
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
vi.mock('@livekit/components-react',()=>({
  LiveKitRoom: ({ children }: { children: unknown }) => children,
  GridLayout: () => null, ParticipantTile: () => null, useTracks: () => [],
  RoomAudioRenderer: () => null, ControlBar: () => null, useRemoteParticipants: () => [],
  useMaybeRoomContext: () => undefined, useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
}));
vi.mock('../data/api',()=>({request:vi.fn().mockResolvedValue({id:'device'}),ApiError:class ApiError extends Error{}}));
import Calls from './Calls';
// happy-dom has no media devices; these tests model a secure, capable browser.
Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({}) } });
afterEach(cleanup);
it('retries a lost call acknowledgement with the same key and kind',async()=>{
 const attempts:unknown[]=[];const command=vi.fn(async(path:string,body:unknown,method?:string)=>{if(path.endsWith('/calls')&&method!=='GET'){attempts.push(body);throw new Error('Response lost')}return {calls:[]}});
 render(<Calls conversation="private" command={command as never}/>);fireEvent.click(screen.getByRole('button',{name:'Start audio call'}));await screen.findByRole('alert');fireEvent.click(screen.getByRole('button',{name:/Retry.*call|Start audio call/}));await waitFor(()=>expect(attempts.length).toBe(2));expect(attempts[1]).toEqual(attempts[0]);
});

it('updates the join button when an open conversation receives call changes', async () => {
  const call = { id: 'call', kind: 'audio', version: 1, state: 'active' };
  // T034: the huddle card reads its own state; only the call list is sequenced.
  const lists = [{ calls: [] }, { calls: [call] }, { calls: [{ ...call, state: 'ended' }] }];
  const command = vi.fn(async (path: string) => (path.endsWith('/huddle') ? { voiceRoom: null, session: null, canJoin: false, canManage: false } : lists.shift()));
  const { rerender } = render(<Calls conversation="private" revision={0} command={command as never} />);
  await waitFor(() => expect(command.mock.calls.filter(([path]) => path.endsWith('/calls'))).toHaveLength(1));
  rerender(<Calls conversation="private" revision={1} command={command as never} />);
  await screen.findByRole('button', { name: 'Join audio call' });
  rerender(<Calls conversation="private" revision={2} command={command as never} />);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Join audio call' })).toBeNull());
});

it('closes a joined room and shows the notice when history reports it ended first', async () => {
  const call = { id: 'call', kind: 'audio', version: 1, state: 'active' };
  const command = vi.fn(async (path: string) =>
    path.endsWith('/token')
      ? { token: 'test', url: 'ws://localhost', call, canEnd: true }
      : { calls: [call] },
  );
  const { rerender } = render(<Calls conversation="private" command={command as never} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Join audio call' }));
  await screen.findByRole('button', { name: 'End call for everyone' });
  command.mockResolvedValueOnce({ calls: [{ ...call, state: 'ended' }] });
  rerender(<Calls conversation="private" revision={1} command={command as never} />);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'End call for everyone' })).toBeNull());
  expect(screen.getByText('Call ended').getAttribute('role')).toBe('status');
});

it.each(['missed', 'ended'])(
  'closes a joined room and hides Join when the server reconciles the call as %s (T007)',
  async (state) => {
    const call = { id: 'call', kind: 'audio', version: 1, state: 'active' };
    const command = vi.fn(async (path: string) =>
      path.endsWith('/token')
        ? { token: 'test', url: 'ws://localhost', call, canEnd: false }
        : { calls: [call] },
    );
    const { rerender } = render(<Calls conversation="private" command={command as never} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Join audio call' }));
    await screen.findByRole('button', { name: 'Leave call' });
    command.mockResolvedValue({ calls: [{ ...call, state, version: 2 }] } as never);
    rerender(<Calls conversation="private" revision={1} command={command as never} />);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Leave call' })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Join audio call' })).toBeNull();
  },
);

it('opens video on a dedicated screen and lets guests leave without ending the call', async () => {
  const call = { id: 'call', kind: 'video', version: 1, state: 'active' };
  const command = vi.fn(async (path: string) =>
    path.endsWith('/token')
      ? { token: 'test', url: 'ws://localhost', call, canEnd: false }
      : { calls: [call] },
  );
  render(<Calls conversation="private" name="Site coordination" command={command as never} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Join video call' }));
  const dialog = await screen.findByRole('dialog', { name: 'Video call' });
  expect(dialog.classList.contains('connect-call-screen')).toBe(true);
  expect(dialog.textContent).toContain('Site coordination');
  expect(screen.queryByRole('button', { name: 'End call for everyone' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Leave call' }));
  expect(screen.queryByRole('dialog', { name: 'Video call' })).toBeNull();
  expect(command.mock.calls.some(([path]) => path.endsWith('/end'))).toBe(false);
});

// T029.02: the prejoin check runs before the join token takes the reservation.
it('does not request a join token when the prejoin check blocks', async () => {
  const call = { id: 'call', kind: 'video', version: 1, state: 'active' };
  const command = vi.fn(async (_path: string) => ({ calls: [call] }));
  const prejoin = vi.fn().mockResolvedValue({
    ok: false,
    blocking: 'Microphone access is off for Workspace.',
    audioOnly: false,
    warning: '',
  });
  render(<Calls conversation="private" command={command as never} prejoin={prejoin} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Join video call' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Microphone access is off for Workspace.');
  expect(prejoin).toHaveBeenCalledWith('video');
  expect(command.mock.calls.some(([path]) => path.endsWith('/token'))).toBe(false);
});

it('joins audio-only with the prejoin notice when the camera is unavailable', async () => {
  const call = { id: 'call', kind: 'video', version: 1, state: 'active' };
  const command = vi.fn(async (path: string) =>
    path.endsWith('/token') ? { token: 'test', url: 'ws://localhost', call, canEnd: false } : { calls: [call] },
  );
  const prejoin = vi.fn().mockResolvedValue({ ok: true, blocking: '', audioOnly: true, warning: 'No camera was found, so you joined with audio only.' });
  render(<Calls conversation="private" command={command as never} prejoin={prejoin} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Join video call' }));
  expect(await screen.findByText('No camera was found, so you joined with audio only.')).toBeTruthy();
});

it('joins the room huddle without ringing and never lists a session as a ringing call (T034)', async () => {
  const session = { id: 'huddle1', kind: 'audio', version: 1, state: 'active', mode: 'huddle' };
  const paths: string[] = [];
  const command = vi.fn(async (path: string, body?: unknown, method?: string) => {
    paths.push(`${method ?? 'POST'} ${path}`);
    if (path.endsWith('/huddle') && method === 'GET') return { voiceRoom: null, session: null, canJoin: true, canManage: false };
    if (path.endsWith('/huddle')) return { call: session, created: true, voiceRoom: null };
    if (path.endsWith('/token')) return { token: 'test', url: 'ws://localhost', call: session, canEnd: false, participant: { reservationId: 'rsv' } };
    return { calls: [session] };
  });
  // T029.02 runs before the huddle token takes the reservation (batch 2).
  const prejoin = vi.fn().mockResolvedValue({ ok: true, blocking: '', audioOnly: false, warning: '' });
  render(<Calls conversation="room" command={command as never} prejoin={prejoin} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Start huddle' }));
  await screen.findByRole('dialog', { name: 'Huddle' });
  expect(paths).toContain('POST /conversations/room/huddle');
  expect(paths).toContain('POST /calls/huddle1/token');
  expect(paths.some((p) => p.endsWith('/conversations/room/calls') && p.startsWith('POST'))).toBe(false);
  expect(screen.queryByRole('button', { name: /End/ })).toBeNull();
  expect(screen.queryByText('Ringing…')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Join audio call' })).toBeNull();
  expect(prejoin).toHaveBeenCalledWith('audio');
});

// T033.03: the person is in this call on another device (phone): the web
// offers to move it here, and the handoff answer joins this browser.
it('offers to move a call that is live on another device and joins with the handoff grant', async () => {
  const call = { id: 'call', kind: 'audio', version: 1, state: 'active' };
  const command = vi.fn(async (path: string, _body?: unknown, _method?: string) => {
    if (path.endsWith('/token')) throw Object.assign(new Error('This call was answered on another of your devices.'), { status: 409, code: 'answered_elsewhere' });
    if (path.endsWith('/handoff')) return { token: 'moved', url: 'ws://localhost', call, canEnd: false, participant: { reservationId: 'rsv-web' } };
    return { calls: [call] };
  });
  const prejoin = vi.fn().mockResolvedValue({ ok: true, blocking: '', audioOnly: false, warning: '' });
  render(<Calls conversation="private" command={command as never} prejoin={prejoin} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Join audio call' }));
  expect(await screen.findByText('You are in this call on another device.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Move call here' }));
  await screen.findByRole('button', { name: 'Leave call' });
  const handoff = command.mock.calls.find(([path]) => path.endsWith('/handoff'));
  expect(handoff?.[0]).toBe('/calls/call/handoff');
  // T043: this build declares stage support (an older one is refused on a stage).
  expect(handoff?.[1]).toEqual({ deviceId: 'device', stage: true });
  // No new call is created and nobody is re-invited.
  expect(command.mock.calls.filter(([path, , method]: unknown[]) => String(path).endsWith('/calls') && method !== 'GET')).toHaveLength(0);
});

// Batch 2b (T033 with T034): the person is in the huddle on another device.
it('offers to move a huddle that is live on another device, without ringing', async () => {
  const session = { id: 'huddle1', kind: 'audio', version: 1, state: 'active', mode: 'huddle' };
  const posts: [string, unknown][] = [];
  const command = vi.fn(async (path: string, body?: unknown, method?: string) => {
    if (method !== 'GET') posts.push([path, body]);
    if (path.endsWith('/huddle') && method === 'GET') return { voiceRoom: null, session: null, canJoin: true, canManage: false };
    if (path.endsWith('/huddle')) return { call: session, created: false, voiceRoom: null };
    if (path.endsWith('/token')) throw Object.assign(new Error('This call was answered on another of your devices.'), { status: 409, code: 'answered_elsewhere' });
    if (path.endsWith('/handoff')) return { token: 'moved', url: 'ws://localhost', call: session, canEnd: false, participant: { reservationId: 'rsv-web' } };
    return { calls: [session] };
  });
  const prejoin = vi.fn().mockResolvedValue({ ok: true, blocking: '', audioOnly: false, warning: '' });
  render(<Calls conversation="room" command={command as never} prejoin={prejoin} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Start huddle' }));
  expect(await screen.findByText('You are in this call on another device.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Move call here' }));
  await screen.findByRole('dialog', { name: 'Huddle' });
  expect(posts.map(([path]) => path)).toEqual(['/conversations/room/huddle', '/calls/huddle1/token', '/calls/huddle1/handoff']);
});
