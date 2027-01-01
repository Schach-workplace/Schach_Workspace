// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  LiveKitRoom: ({ children }: { children: unknown }) => children,
  GridLayout: () => null,
  ParticipantTile: () => null,
  useTracks: () => [],
  RoomAudioRenderer: () => null,
  ControlBar: () => null,
  useRemoteParticipants: () => [],
  // T029: the call media monitor reads the room context.
  useMaybeRoomContext: () => undefined,
  useIsMuted: () => false,
  useTrackRefContext: () => ({}),
  isTrackReference: () => true,
}));
vi.mock('./webDevice', () => ({
  useSignedInUserId: () => 'bob',
  registerWebDevice: async () => 'device-1',
}));

import Calls from './Calls';

// happy-dom has no media devices; these tests model a secure, capable browser.
Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({}) } });
afterEach(cleanup);

const row = (id: string, extra: object) => ({
  id,
  kind: 'audio',
  version: 2,
  state: 'ended',
  createdBy: 'alice',
  createdAt: '2026-12-15T10:00:00Z',
  answered: false,
  declined: false,
  ...extra,
});

it('lists recent calls with the same labels as the native timeline', async () => {
  const rows = [
    row('active', { state: 'active' }),
    row('missed', { state: 'missed' }),
    row('no-answer', { state: 'missed', createdBy: 'bob' }),
    row('completed', { kind: 'video', answered: true }),
    row('declined', { declined: true }),
  ];
  const command = vi.fn(async () => ({ calls: rows }));
  render(<Calls conversation="dm" command={command as never} />);
  const list = await screen.findByRole('list', { name: 'Recent calls' });
  const items = within(list).getAllByRole('listitem').map((item) => item.textContent ?? '');
  expect(items[0]).toContain('Voice call · In progress');
  expect(items[1]).toContain('Voice call · Missed');
  expect(items[1]).toContain('Incoming');
  expect(items[2]).toContain('Voice call · No answer');
  expect(items[2]).toContain('Outgoing');
  expect(items[3]).toContain('Video call · Completed');
  expect(items[4]).toContain('Voice call · Declined');
  // An in-progress call is joined, not redialled.
  expect(within(list).getAllByRole('button')).toHaveLength(4);
});

it('offers a recap only for a call whose words were written down', async () => {
  const rows = [
    row('words', { kind: 'video', answered: true, hasTranscript: true }),
    row('no-words', { answered: true }),
  ];
  const command = vi.fn(async () => ({ calls: rows }));
  render(<Calls conversation="dm" company="c1" command={command as never} />);
  const list = await screen.findByRole('list', { name: 'Recent calls' });
  expect(within(list).getAllByRole('button', { name: /^Recap: / }).map((one) => one.getAttribute('aria-label'))).toEqual([
    expect.stringContaining('Recap: Video call, Completed'),
  ]);
});

it('redials a finished call as a new call through the existing route', async () => {
  const command = vi.fn(async (path: string, body: unknown, method?: string) => {
    if (path === '/conversations/dm/calls' && method === 'GET')
      return { calls: [row('old', { kind: 'video', state: 'missed' })] };
    if (path === '/conversations/dm/calls') return { id: 'new-call' };
    if (path === '/calls/new-call/token')
      return {
        token: 'jwt',
        url: 'wss://rtc.test',
        call: { id: 'new-call', kind: 'video', version: 1, state: 'active', createdBy: 'bob' },
        canEnd: true,
      };
    // T042: not a meeting's call.
    if (path.endsWith('/breakouts')) throw Object.assign(new Error('Not found.'), { status: 404 });
    throw new Error('unexpected ' + path + JSON.stringify(body));
  });
  render(<Calls conversation="dm" name="Alice" command={command as never} />);
  fireEvent.click(await screen.findByRole('button', { name: /^Call again: Video call, Missed/ }));
  await screen.findByRole('dialog', { name: 'Video call' });
  const start = command.mock.calls.find(
    ([path, , method]) => path === '/conversations/dm/calls' && method !== 'GET',
  );
  expect(start?.[1]).toMatchObject({ kind: 'video' });
  expect(command).toHaveBeenCalledWith('/calls/new-call/token', { deviceId: 'device-1', lifecycleReports: true });
});

it('refreshes a ringing row to missed when the call_missed revision arrives', async () => {
  // T034: the huddle card reads its own state; only the call list is sequenced.
  const lists = [{ calls: [row('call', { state: 'active' })] }, { calls: [row('call', { state: 'missed' })] }];
  const command = vi.fn(async (path: string) => (path.endsWith('/huddle') ? null : lists.shift()));
  const { rerender } = render(<Calls conversation="dm" revision={0} command={command as never} />);
  await screen.findByText(/In progress/);
  rerender(<Calls conversation="dm" revision={1} command={command as never} />);
  await waitFor(() => expect(screen.getByRole('list', { name: 'Recent calls' }).textContent).toContain('Missed'));
});
