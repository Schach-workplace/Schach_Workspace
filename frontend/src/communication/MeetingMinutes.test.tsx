// @vitest-environment happy-dom
// The minutes of a meeting on the website: what is read and when, the sign and the notice in the meeting, stop and
// start for the host, and the state in the details of the meeting.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const request = vi.fn();
vi.mock('../data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/api')>()),
  request: (...args: unknown[]) => request(...args),
}));
vi.mock('@livekit/components-react', () => ({
  useLocalParticipant: () => ({ localParticipant: {} }),
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  LiveKitRoom: ({ children }: { children: unknown }) => children,
  GridLayout: () => null,
  ParticipantTile: () => null,
  useTracks: () => [],
  RoomAudioRenderer: () => null,
  ControlBar: () => null,
  useRemoteParticipants: () => [],
  useIsMuted: () => false,
  useMaybeRoomContext: () => undefined,
  useTrackRefContext: () => ({}),
  isTrackReference: () => true,
}));
const hints = vi.hoisted(() => new Set<(hint: unknown) => void>());
vi.mock('./realtime', () => ({
  acquireRealtime: () => ({
    // Everything else of the connection is silent.
    connection: new Proxy({
      onHint: (listener: (hint: unknown) => void) => {
        hints.add(listener);
        return () => hints.delete(listener);
      },
    } as Record<string, unknown>, { get: (own, name: string) => own[name] ?? (() => () => undefined) }),
    release: () => undefined,
  }),
}));

import { ApiError } from '../data/api';
import CallRoom from './CallRoom';
import { MinutesOfCall } from './MeetingMinutes';
import { useMeetingMinutes } from './useMeetingMinutes';

const MINUTES = '/companies/c1/calls/call/minutes';
const answer = (over: object = {}) => ({
  state: 'listening', reason: '', transcriptId: '', recapId: '', summary: false, checked: false, pending: 0, gaps: 0,
  startedAt: '', endedAt: '', retentionDays: 0, canControl: false, ...over,
});
let routes: Record<string, () => unknown>;
const count = (path: string, method = 'GET') =>
  request.mock.calls.filter(([p, o]) => p === path && ((o as { method?: string } | undefined)?.method ?? 'GET') === method).length;

beforeEach(() => {
  routes = { 'GET /companies/c1/calls/call': () => ({ call: { id: 'call', kind: 'audio', state: 'active', version: 1 } }) };
  request.mockReset();
  request.mockImplementation(async (path: string, options: { method?: string } = {}) => {
    const route = routes[`${options.method ?? 'GET'} ${path}`];
    if (route) return route();
    throw new ApiError('Not found.', 404, 'not_found');
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// The notice is told once for each person and meeting, so every test has a meeting of its own.
let meetings = 0;
const room = (meetingId = `meeting-${++meetings}`, over: object = {}) => {
  const onClose = vi.fn();
  const view = render(
    <CallRoom
      company="c1"
      connection={{
        token: 'jwt', url: 'wss://rtc.test',
        call: { id: 'call', conversationId: 'chat', kind: 'audio', version: 1, state: 'active', createdBy: 'host' },
        meeting: { meetingId, occurrenceId: 'occurrence', publishSources: ['microphone'] },
        ...over,
      }}
      name="Site review"
      userId="me"
      onClose={onClose}
      endCall={async () => ({})}
    />,
  );
  return { ...view, meetingId, onClose };
};
const notice = () => screen.queryByRole('alertdialog', { name: 'This meeting is being written down' });
const sign = () => screen.queryByRole('status', { name: /^Minutes on\./ });
const more = () => fireEvent.click(screen.getByRole('button', { name: 'More meeting tools' }));

it('shows the sign and tells each person once, also how long the text is kept', async () => {
  // As in real life, the meeting is on the screen before the answer comes.
  routes[`GET ${MINUTES}`] = () => new Promise((resolve) => setTimeout(resolve, 30, answer()));
  const first = room();
  const told = await screen.findByRole('alertdialog', { name: 'This meeting is being written down' });
  expect(sign()?.textContent).toContain('Minutes on');
  expect(within(told).getAllByRole('listitem').map((line) => line.textContent)).toEqual([
    "What people of the company say is turned into text on the company's own servers. No sound is kept.",
    'Everybody who takes part gets the minutes after the meeting.',
    'The text is kept until the host deletes it.',
  ]);
  await waitFor(() => expect(document.activeElement).toBe(told));
  // It tells and does not ask.
  expect(within(told).getAllByRole('button').map((one) => one.textContent)).toEqual(['Leave', 'OK']);
  fireEvent.click(within(told).getByRole('button', { name: 'OK' }));
  expect(notice()).toBeNull();
  expect(sign()).toBeTruthy();
  first.unmount();
  room(first.meetingId);
  await waitFor(() => expect(sign()).toBeTruthy());
  expect(notice()).toBeNull();
});

it('closes the notice with Escape, and Leave asks to leave the meeting', async () => {
  routes[`GET ${MINUTES}`] = () => answer();
  const { onClose } = room();
  fireEvent.keyDown(await screen.findByRole('alertdialog'), { key: 'Escape' });
  expect(notice()).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  cleanup();
  const other = room();
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }));
  const question = await screen.findByRole('dialog', { name: 'Leave meeting?' });
  fireEvent.click(within(question).getByRole('button', { name: 'Leave meeting' }));
  expect(other.onClose).toHaveBeenCalledOnce();
});

it('waits with the notice while another dialog is open', async () => {
  let state = answer({ state: 'off', reason: 'meeting_switch' });
  routes[`GET ${MINUTES}`] = () => state;
  room();
  await waitFor(() => expect(count(MINUTES)).toBe(1));
  fireEvent.click(screen.getByRole('button', { name: 'Leave meeting' }));
  const question = await screen.findByRole('dialog', { name: 'Leave meeting?' });
  state = answer();
  act(() => hints.forEach((tell) => tell({ kind: 'changed', conversationId: 'chat', eventKind: 'call_captions_changed' })));
  await waitFor(() => expect(screen.getByLabelText(/^Minutes on\./)).toBeTruthy());
  expect(screen.queryByText('This meeting is being written down')).toBeNull();
  fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }));
  expect(await screen.findByRole('alertdialog', { name: 'This meeting is being written down' })).toBeTruthy();
});

it('lets the host stop after a question, and start again', async () => {
  let state = answer({ canControl: true });
  routes[`GET ${MINUTES}`] = () => state;
  routes[`POST ${MINUTES}/stop`] = () => (state = answer({ state: 'off', reason: 'meeting_switch', canControl: true }));
  routes[`POST ${MINUTES}/start`] = () => (state = answer({ canControl: true }));
  room();
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'OK' }));
  more();
  fireEvent.click(screen.getByRole('button', { name: 'Stop minutes' }));
  let question = await screen.findByRole('dialog', { name: 'Stop the minutes?' });
  expect(question.textContent).toContain('You can start again.');
  fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }));
  expect(count(`${MINUTES}/stop`, 'POST')).toBe(0);
  more();
  fireEvent.click(screen.getByRole('button', { name: 'Stop minutes' }));
  question = await screen.findByRole('dialog', { name: 'Stop the minutes?' });
  fireEvent.click(within(question).getByRole('button', { name: 'Stop minutes' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Stop the minutes?' })).toBeNull());
  expect(sign()).toBeNull();
  expect(screen.getByText('Minutes stopped').getAttribute('role')).toBe('status');
  more();
  expect(screen.getByText('Minutes are off for this meeting.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Start minutes' }));
  await waitFor(() => expect(sign()).toBeTruthy());
  expect([count(`${MINUTES}/stop`, 'POST'), count(`${MINUTES}/start`, 'POST')]).toEqual([1, 1]);
});

it('keeps the question open and says why when stopping is refused', async () => {
  routes[`GET ${MINUTES}`] = () => answer({ canControl: true });
  routes[`POST ${MINUTES}/stop`] = () => { throw new ApiError('no', 403, 'forbidden'); };
  room();
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'OK' }));
  more();
  fireEvent.click(screen.getByRole('button', { name: 'Stop minutes' }));
  const question = await screen.findByRole('dialog', { name: 'Stop the minutes?' });
  fireEvent.click(within(question).getByRole('button', { name: 'Stop minutes' }));
  expect((await within(question).findByRole('alert')).textContent).toBe('Only the host can change the minutes.');
  expect(screen.getByLabelText(/^Minutes on\./)).toBeTruthy();
});

it('gives other people the state without a button, and the host nothing when the company has minutes off', async () => {
  routes[`GET ${MINUTES}`] = () => answer();
  room();
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'OK' }));
  more();
  expect(screen.getByText('This meeting is being written down.', { selector: 'p' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /minutes/i })).toBeNull();
  cleanup();
  routes[`GET ${MINUTES}`] = () => answer({ state: 'off', reason: 'company_switch', canControl: true });
  room();
  await waitFor(() => expect(count(MINUTES)).toBe(2));
  more();
  expect(await screen.findByText('Minutes are off for this company.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /minutes/i })).toBeNull();
});

it('changes nothing on an older server, and never asks for a plain call', async () => {
  room();
  await waitFor(() => expect(count(MINUTES)).toBe(1));
  more();
  expect(screen.queryByText(/minutes|written down|not available/i)).toBeNull();
  expect(notice()).toBeNull();
  cleanup();
  request.mockClear();
  room('none', { meeting: undefined });
  await waitFor(() => expect(request).toHaveBeenCalled());
  expect(count(MINUTES)).toBe(0);
});

function Probe({ live = false }: { live?: boolean }) {
  const { minutes } = useMeetingMinutes('c1', 'call', true, { live, userId: 'me', conversationId: 'chat' });
  return <p>{minutes?.state ?? 'nothing'}</p>;
}
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

it('asks again while it is written, keeps the last answer without a network, and stops at the end', async () => {
  vi.useFakeTimers();
  let state: () => unknown = () => answer({ state: 'writing' });
  routes[`GET ${MINUTES}`] = () => state();
  render(<Probe />);
  await pass(0);
  expect(screen.getByText('writing')).toBeTruthy();
  state = () => { throw new TypeError('Failed to fetch'); };
  await pass(3000);
  expect([count(MINUTES), !!screen.getByText('writing')]).toEqual([2, true]);
  state = () => answer({ state: 'ready' });
  await pass(3000);
  expect(screen.getByText('ready')).toBeTruthy();
  await pass(60_000);
  expect(count(MINUTES)).toBe(3);
});

it('pauses while the tab is hidden and reads at once when the person comes back', async () => {
  vi.useFakeTimers();
  routes[`GET ${MINUTES}`] = () => answer();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  render(<Probe live />);
  await pass(0);
  const show = (value: DocumentVisibilityState) => act(() => {
    visibility.mockReturnValue(value);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  show('hidden');
  await pass(60_000);
  expect(count(MINUTES)).toBe(1);
  show('visible');
  await pass(0);
  expect(count(MINUTES)).toBe(2);
});

it('reads again after an event of this call, not of another chat', async () => {
  vi.useFakeTimers();
  routes[`GET ${MINUTES}`] = () => answer();
  render(<Probe live />);
  await pass(0);
  const tell = async (hint: object) => {
    act(() => hints.forEach((listener) => listener(hint)));
    await pass(0);
  };
  await tell({ kind: 'changed', conversationId: 'other', eventKind: 'call_captions_changed' });
  await tell({ kind: 'changed', conversationId: 'chat', eventKind: 'message_created' });
  expect(count(MINUTES)).toBe(1);
  await tell({ kind: 'changed', conversationId: 'chat', eventKind: 'call_captions_changed' });
  await tell({ kind: 'refetch_required' });
  expect(count(MINUTES)).toBe(3);
});

const result = (part?: number) => {
  const onOpen = vi.fn();
  render(<MinutesOfCall company="c1" call="call" occurrenceId="" part={part} disabled={false} onOpen={onOpen} />);
  return onOpen;
};

it.each([
  ['writing', {}, 'The minutes are being written.', 'See minutes'],
  ['ready', {}, 'The minutes are ready.', 'See minutes'],
  ['failed', {}, 'The minutes could not be written.', 'See minutes'],
  ['off', {}, 'Minutes are off for this meeting.', 'Meeting recap'],
  ['none', { reason: 'nobody_spoke' }, 'Nobody spoke. There are no minutes.', ''],
])('says in the details of the meeting that the minutes are %s', async (state, over, line, button) => {
  routes[`GET ${MINUTES}`] = () => answer({ state, ...over });
  const onOpen = result();
  expect((await screen.findByRole('status')).textContent).toContain(line);
  expect(screen.queryAllByRole('button').map((one) => one.textContent?.trim())).toEqual(button ? [button] : []);
  if (!button) return;
  fireEvent.click(screen.getByRole('button', { name: button }));
  expect(onOpen).toHaveBeenCalledOnce();
});

it('lets the host try again in the details, and keeps the old button on an older server', async () => {
  let state = answer({ state: 'failed', canControl: true });
  routes[`GET ${MINUTES}`] = () => state;
  routes[`POST ${MINUTES}/retry`] = () => (state = answer({ state: 'writing', canControl: true }));
  result(2);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again. Write the minutes' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Writing the minutes, part 2 The minutes are being written.'));
  expect(screen.getByRole('button', { name: 'See minutes, part 2' })).toBeTruthy();
  cleanup();
  routes = {};
  result();
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
  expect(screen.getByRole('button', { name: 'Meeting recap' })).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
});

it('asks for the minutes of this meeting, because its call can go on for the next one', async () => {
  routes[`GET ${MINUTES}?occurrence=occ_1`] = () => answer({ state: 'ready' });
  render(<MinutesOfCall company="c1" call="call" occurrenceId="occ_1" disabled={false} onOpen={vi.fn()} />);
  expect((await screen.findByRole('status')).textContent).toContain('The minutes are ready.');
});
