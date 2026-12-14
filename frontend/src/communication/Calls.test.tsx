// @vitest-environment happy-dom
import React from "react";
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
vi.mock('@livekit/components-react',()=>({LiveKitRoom:({children}:{children:unknown})=>children,VideoConference:()=>null,RoomAudioRenderer:()=>null,ControlBar:()=>null}));
vi.mock('../data/api',()=>({request:vi.fn().mockResolvedValue({id:'device'})}));
import Calls from './Calls';
afterEach(cleanup);
it('retries a lost call acknowledgement with the same key and kind',async()=>{
 const attempts:unknown[]=[];const command=vi.fn(async(path:string,body:unknown,method?:string)=>{if(path.endsWith('/calls')&&method!=='GET'){attempts.push(body);throw new Error('Response lost')}return {calls:[]}});
 render(<Calls conversation="private" command={command as never}/>);fireEvent.click(screen.getByRole('button',{name:'Start audio call'}));await screen.findByRole('alert');fireEvent.click(screen.getByRole('button',{name:/Retry.*call|Start audio call/}));await waitFor(()=>expect(attempts.length).toBe(2));expect(attempts[1]).toEqual(attempts[0]);
});

it('updates the join button when an open conversation receives call changes', async () => {
  const call = { id: 'call', kind: 'audio', version: 1, state: 'active' };
  const command = vi.fn()
    .mockResolvedValueOnce({ calls: [] })
    .mockResolvedValueOnce({ calls: [call] })
    .mockResolvedValueOnce({ calls: [{ ...call, state: 'ended' }] });
  const { rerender } = render(<Calls conversation="private" revision={0} command={command} />);
  await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
  rerender(<Calls conversation="private" revision={1} command={command} />);
  await screen.findByRole('button', { name: 'Join audio call' });
  rerender(<Calls conversation="private" revision={2} command={command} />);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Join audio call' })).toBeNull());
});

it('closes a joined room when the server reports the call ended', async () => {
  const call = { id: 'call', kind: 'audio', version: 1, state: 'active' };
  const command = vi.fn(async (path: string) =>
    path.endsWith('/token')
      ? { token: 'test', url: 'ws://localhost', call }
      : { calls: [call] },
  );
  const { rerender } = render(<Calls conversation="private" command={command as never} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Join audio call' }));
  await screen.findByRole('button', { name: 'End call for everyone' });
  command.mockResolvedValueOnce({ calls: [{ ...call, state: 'ended' }] });
  rerender(<Calls conversation="private" revision={1} command={command as never} />);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'End call for everyone' })).toBeNull());
});
