// @vitest-environment happy-dom
import React from "react";
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
vi.mock('@livekit/components-react',()=>({
  LiveKitRoom: ({ children }: { children: unknown }) => children,
  GridLayout: () => null, ParticipantTile: () => null, useTracks: () => [],
  RoomAudioRenderer: () => null, ControlBar: () => null, useRemoteParticipants: () => [],
  useMaybeRoomContext: () => undefined,
}));
vi.mock('../data/api',()=>({request:vi.fn().mockResolvedValue({id:'device'})}));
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

it('closes a joined room when the server reports the call ended', async () => {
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
