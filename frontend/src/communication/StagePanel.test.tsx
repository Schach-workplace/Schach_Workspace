// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const live = vi.hoisted(() => ({
  canPublish: false as boolean | undefined,
  microphone: vi.fn(async (_on: boolean) => undefined),
  audio: [] as unknown[],
  controls: [] as unknown[],
}));
vi.mock('@livekit/components-react', () => ({
  LiveKitRoom: ({ children, audio }: { children: unknown; audio: unknown }) => {
    live.audio.push(audio);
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
    if (method === 'GET') return { stage: server.stage };
    if (server.fail) throw new Error(server.fail);
    return { changed: true, stage: server.stage };
  });
  const view = (revision: number) => (
    <CallRoom
      connection={{ token: 't', url: 'ws://x', call: { id: 'call', kind: 'audio', version: 1, state: 'active', mode: 'voice_room', stage: true }, publish: { sources: [] } }}
      name="General"
      userId="me"
      onClose={() => undefined}
      endCall={async () => undefined}
      stage={{ conversation: 'c1', command: command as never, revision, nameOf: (id) => names[id] ?? '' }}
    />
  );
  const rendered = render(view(0));
  let revision = 0;
  const hint = async () => {
    await act(async () => rendered.rerender(view(++revision)));
  };
  return { command, server, hint };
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
    const listeners = screen.getByRole('list', { name: 'Listeners' });
    expect(within(listeners).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /mute/i })).toBeNull();
    server.fail = 'This record changed since you opened it.';
    fireEvent.click(screen.getByRole('button', { name: 'Move to audience: Alice' }));
    expect((await screen.findByRole('alert')).textContent).toContain('changed');
  });
});
