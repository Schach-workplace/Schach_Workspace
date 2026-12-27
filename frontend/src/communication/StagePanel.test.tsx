// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const live = vi.hoisted(() => ({
  canPublish: false as boolean | undefined,
  microphone: vi.fn(async (_on: boolean) => undefined),
  audio: [] as unknown[],
  room: {} as { token?: string; connect?: boolean; onDisconnected?: () => void; onError?: (e: Error) => void },
  controls: [] as unknown[],
}));
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  LiveKitRoom: ({ children, ...props }: { children: unknown; audio: unknown }) => {
    live.audio.push(props.audio);
    live.room = props as never;
    return children;
  },
  RoomAudioRenderer: () => null,
  ControlBar: ({ controls }: { controls: unknown }) => {
    live.controls.push(controls);
    return <button type="button">Microphone</button>;
  },
  GridLayout: () => null,
  ParticipantTile: () => null,
  useTracks: () => [],
  useRemoteParticipants: () => [],
  useMaybeRoomContext: () => ({
    on: () => undefined,
    off: () => undefined,
    localParticipant: { setMicrophoneEnabled: live.microphone, setCameraEnabled: live.microphone, setScreenShareEnabled: live.microphone },
  }),
  useLocalParticipant: () => ({ localParticipant: { permissions: { canPublish: live.canPublish } }, isMicrophoneEnabled: false }),
}));
vi.mock('./CallMedia', () => ({ CallMediaMonitor: () => null, useCallRoomSetup: () => ({ options: {}, connectOptions: {}, rtc: {} }) }));
vi.mock('../calls/devices/CallDeviceControls', () => ({ CallDeviceControls: () => null }));
vi.mock('../calls/devices/CallShareControl', () => ({ CallShareControl: () => null }));
vi.mock('../data/api', async (original) => ({ ...(await original<object>()), request: vi.fn().mockResolvedValue({ id: 'device' }) }));
import CallRoom from './CallRoom';
import Calls from './Calls';
Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({}) } });

const names: Record<string, string> = { a: 'Alice', b: 'Bob', c: 'Carol' };
const stage = (me: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  callId: 'call',
  me: { joined: true, role: 'listener', request: '', revision: 1, moderator: false, sources: [], applied: true, ...me },
  speakers: [{ userId: 'a', revision: 1 }],
  audience: 3,
  audienceCap: 50,
  ...extra,
});

function setup(first: ReturnType<typeof stage>) {
  const server = { stage: first, fail: '' };
  const command = vi.fn(async (path: string, body?: unknown, method?: string) => {
    if (path.endsWith('/webinar')) return { webinar: null };
    if (path.includes('/stage/listeners')) {
      const asked = new URLSearchParams(path.split('?')[1] ?? '');
      if (asked.get('q')) return { listeners: [{ userId: 'z', name: 'Zoe' }], next: '' };
      if (asked.get('after')) return { listeners: [{ userId: 'e', name: 'Eve' }], next: '' };
      return { listeners: [{ userId: 'b', name: 'Bob' }, { userId: 'c', name: 'Carol' }, { userId: 'd', name: 'Dan' }], next: 'd' };
    }
    if (method === 'GET') return { stage: server.stage };
    if (server.fail) throw new Error(server.fail);
    return { changed: true, stage: server.stage };
  });
  const rejoin = vi.fn();
  const onReplaced = vi.fn();
  const onClose = vi.fn();
  const report = vi.fn(async () => undefined);
  // One connection object, as the parent keeps it.
  const connection = { token: 't', grantId: 'grant1', url: 'ws://x', deviceId: 'device', participant: { reservationId: 'rsv' }, call: { id: 'call', kind: 'audio', version: 1, state: 'active', mode: 'voice_room', stage: true }, publish: { sources: [] } };
  const view = (revision: number) => (
    <CallRoom
      connection={connection}
      name="General"
      userId="me"
      onClose={onClose}
      endCall={async () => undefined}
      report={report}
      rejoin={rejoin}
      onReplaced={onReplaced}
      stage={{ conversation: 'c1', command: command as never, revision, nameOf: (id) => names[id] ?? '' }}
    />
  );
  const rendered = render(view(0));
  let revision = 0;
  const hint = async () => {
    await act(async () => rendered.rerender(view(++revision)));
  };
  return { command, server, hint, connection, rejoin, onReplaced, onClose, report };
}

beforeEach(() => {
  live.canPublish = false;
  live.microphone.mockClear();
  live.audio.length = 0;
  live.controls.length = 0;
});
afterEach(cleanup);

describe('joining a stage from the channel', () => {
  it('declares stage support and lets a listener without a microphone in', async () => {
    const call = { id: 'call', kind: 'audio', version: 1, state: 'active', mode: 'voice_room', stage: true };
    const room = { id: 'vr', conversationId: 'c1', name: 'Town hall', kind: 'audio', state: 'open', threadRootId: '', generation: 1, version: 1, createdBy: 'a', stage: true, audienceCap: 50 };
    const command = vi.fn(async (path: string, _body?: unknown, method?: string) => {
      if (path.endsWith('/webinar')) return { webinar: null };
      if (path.endsWith('/stage')) return { stage: stage() };
      if (path.endsWith('/token')) return { token: 't', url: 'ws://x', call, canEnd: false, publish: { sources: [] } };
      if (path.endsWith('/huddle'))
        return method === 'GET'
          ? { voiceRoom: room, session: { call, roster: [], occupied: 3, joined: false }, canJoin: true, canManage: false }
          : { call, created: false, voiceRoom: room };
      return { calls: [] };
    });
    const prejoin = vi.fn(async () => ({ ok: false, blocking: 'Microphone access is off.', audioOnly: false, warning: '' }));
    render(<Calls conversation="c1" command={command as never} prejoin={prejoin} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Join Town hall' }));
    expect(await screen.findByRole('dialog', { name: 'Stage' })).toBeTruthy();
    expect(prejoin).not.toHaveBeenCalled();
    expect(command).toHaveBeenCalledWith('/conversations/c1/huddle', { kind: 'audio', startThread: false, stage: true });
    expect(command).toHaveBeenCalledWith('/calls/call/token', { deviceId: 'device', lifecycleReports: true, stage: true });
  });
});

describe('rejoining after a role change', () => {
  const drop = () => act(async () => live.room.onDisconnected?.());

  it('connects again in place with a fresh token when the server refuses the old one', async () => {
    const { rejoin, onClose, onReplaced, report, connection } = setup(stage());
    await screen.findByText(/You are listening/);
    let answer: (value: unknown) => void = () => undefined;
    rejoin.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await drop();
    // While the token is fetched the refused one is not tried again.
    expect(live.room.connect).toBe(false);
    act(() => live.room.onError?.(new Error('could not establish signal connection')));
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => answer({ ...connection, token: 'fresh' }));
    expect(live.room).toMatchObject({ token: 'fresh', connect: true });
    expect(rejoin).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(onReplaced).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('hands over a new reservation without reporting a leave', async () => {
    const { rejoin, onReplaced, onClose, report, connection } = setup(stage());
    await screen.findByText(/You are listening/);
    const fresh = { ...connection, token: 'fresh', participant: { reservationId: 'rsv2' } };
    rejoin.mockResolvedValue(fresh);
    await drop();
    expect(onReplaced).toHaveBeenCalledWith(fresh);
    expect(onClose).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('gives way to another tab of this browser without ending its place', async () => {
    const { rejoin, onClose, report } = setup(stage());
    await screen.findByText(/You are listening/);
    rejoin.mockRejectedValue(Object.assign(new Error('You joined this stage in another tab.'), { code: 'joined_in_another_tab' }));
    await drop();
    expect(rejoin).toHaveBeenCalledWith('grant1');
    expect(onClose).toHaveBeenCalledTimes(1);
    // Both tabs hold the same reservation: a leave would end the other one.
    expect(report).not.toHaveBeenCalled();
  });

  it('names its newest grant when it rejoins again', async () => {
    const { rejoin, connection } = setup(stage());
    await screen.findByText(/You are listening/);
    rejoin.mockResolvedValue({ ...connection, token: 'fresh', grantId: 'grant2' });
    await drop();
    await drop();
    expect(rejoin.mock.calls.map(([grant]) => grant)).toEqual(['grant1', 'grant2']);
  });

  it('leaves when the person may not be there any more, and after repeated refusals', async () => {
    const gone = setup(stage());
    await screen.findByText(/You are listening/);
    gone.rejoin.mockRejectedValue(new Error('This call has ended.'));
    await drop();
    expect(gone.onClose).toHaveBeenCalledTimes(1);
    cleanup();
    const flapping = setup(stage());
    await screen.findByText(/You are listening/);
    flapping.rejoin.mockResolvedValue({ ...flapping.connection, token: 'again' });
    for (let i = 0; i < 4; i++) await drop();
    expect(flapping.rejoin).toHaveBeenCalledTimes(3);
    expect(flapping.onClose).toHaveBeenCalledTimes(1);
  });
});

describe('StagePanel in a call', () => {
  it('joins with nothing published and offers a listener no microphone', async () => {
    const { command } = setup(stage());
    expect(await screen.findByText('You are listening. Nobody can hear you.')).toBeTruthy();
    expect(live.audio.every((value) => value === false)).toBe(true);
    expect(screen.queryByRole('button', { name: 'Microphone' })).toBeNull();
    expect(screen.getByText(/3 of 50 listening/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Ask to speak/ }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/calls/call/stage', { action: 'request' }));
  });

  it('never opens the microphone of a person who was brought on stage', async () => {
    const { server, hint } = setup(stage({ request: 'requested' }));
    await screen.findByText(/A moderator will decide/);
    server.stage = stage({ role: 'speaker', sources: ['microphone'] });
    live.canPublish = true;
    await hint();
    expect(await screen.findByRole('button', { name: 'Microphone' })).toBeTruthy();
    expect(screen.getByText(/microphone is off until you turn it on/)).toBeTruthy();
    expect(live.microphone).not.toHaveBeenCalled();
  });

  it('hides the microphone and stops capture when the person is moved to the audience', async () => {
    live.canPublish = true;
    const { server, hint } = setup(stage({ role: 'speaker', sources: ['microphone'] }));
    await screen.findByRole('button', { name: 'Microphone' });
    server.stage = stage();
    live.canPublish = false;
    await hint();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Microphone' })).toBeNull());
    expect(live.microphone.mock.calls.length).toBeGreaterThan(0);
    expect(live.microphone.mock.calls.every(([on]) => on === false)).toBe(true);
  });

  it('tells a moderator that the audience is over its limit', async () => {
    setup(stage({ moderator: true }, { overLimit: 2 }));
    expect(await screen.findByText(/2 over its limit/)).toBeTruthy();
    cleanup();
    setup(stage({}, { overLimit: 2 }));
    await screen.findByText(/You are listening/);
    expect(screen.queryByText(/over its limit/)).toBeNull();
  });

  it('does not trust the server view alone: without the provider right there is no microphone', async () => {
    setup(stage({ role: 'speaker', sources: ['microphone'] }));
    await screen.findByText(/You are on stage/);
    expect(screen.queryByRole('button', { name: 'Microphone' })).toBeNull();
  });

  it('gives a moderator the queue, with the revision they decided on', async () => {
    const { command, server } = setup(
      stage({ moderator: true }, { requests: [{ userId: 'b', revision: 4 }], invited: [{ userId: 'c', revision: 2 }], listeners: ['b', 'c', 'd'] }),
    );
    const queue = await screen.findByRole('list', { name: 'Requests to speak' });
    fireEvent.click(within(queue).getByRole('button', { name: 'Bring on stage: Bob' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/calls/call/stage', { action: 'approve', userId: 'b', expectedRevision: 4 }));
    fireEvent.click(screen.getByRole('button', { name: 'Invite a listener to speak' }));
    // Bob asked and Carol is invited already: only Dan can be invited.
    await screen.findByRole('button', { name: 'Invite to speak: Dan' });
    const listeners = screen.getByRole('list', { name: 'Listeners' });
    expect(within(listeners).getAllByRole('button')).toHaveLength(1);
    // The rest is reached by page and by name.
    fireEvent.click(screen.getByRole('button', { name: 'Show more listeners' }));
    await screen.findByRole('button', { name: 'Invite to speak: Eve' });
    expect(within(listeners).getAllByRole('button')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Find a listener'), { target: { value: 'zo' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Invite to speak: Zoe' }));
    await waitFor(() => expect(command).toHaveBeenCalledWith('/calls/call/stage', { action: 'invite', userId: 'z' }));
    expect(within(listeners).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /mute/i })).toBeNull();
    server.fail = 'This record changed since you opened it.';
    fireEvent.click(screen.getByRole('button', { name: 'Move to audience: Alice' }));
    expect((await screen.findByRole('alert')).textContent).toContain('changed');
  });
});
