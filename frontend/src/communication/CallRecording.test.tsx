// @vitest-environment happy-dom
// T044: call recording with consent on the web call screen, the join path
// and the room's recordings list.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const request = vi.fn();
vi.mock('../data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/api')>()),
  request: (...args: unknown[]) => request(...args),
}));
vi.mock('@livekit/components-react', () => ({
  LiveKitRoom: ({ children }: { children: unknown }) => children,
  GridLayout: () => null,
  ParticipantTile: () => null,
  useTracks: () => [],
  RoomAudioRenderer: () => null,
  ControlBar: () => null,
  useRemoteParticipants: () => [],
  useLocalParticipant: () => ({ localParticipant: {}, isMicrophoneEnabled: false }),
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  useIsMuted: () => false,
  useMaybeRoomContext: () => undefined,
  useTrackRefContext: () => ({}),
  isTrackReference: () => true,
}));

import { ApiError } from '../data/api';
import CallRoom from './CallRoom';
import Calls from './Calls';
import CallRecordings, { CompanyCallRecordings, OccurrenceCallRecordings } from './CallRecordings';
import { recordingApi } from './callRecordingClient';
import type { CallRecordingView } from '../../../shared/communication/callRecording';

const call = { id: 'call', kind: 'audio', version: 1, state: 'active', createdBy: 'host' };
const connection = { token: 'jwt', url: 'wss://rtc.test', call, canEnd: true };
const STATUS = '/companies/c1/calls/call/recording';

/** Record call stands under More. Open or not, afterwards it is open. */
function openMore() {
  const more = screen.getByRole('button', { name: 'More call tools' });
  if (more.getAttribute('aria-expanded') !== 'true') fireEvent.click(more);
}

function view(over: Partial<CallRecordingView> = {}): CallRecordingView {
  return {
    id: 'rec_1',
    callId: 'call',
    conversationId: 'room',
    state: 'consent_pending',
    reason: '',
    requestedBy: 'host',
    requestedAt: '2026-12-17T10:00:00Z',
    version: 1,
    myConsent: 'pending',
    pendingUserIds: ['me'],
    consentRequired: 2,
    consentGranted: 1,
    capturing: false,
    canStop: false,
    canPlay: false,
    ...over,
  };
}

type Route = (options: { method?: string; body?: any }) => unknown;
let routes: Record<string, Route>;
const sent = (path: string, method = 'POST') =>
  request.mock.calls.filter(([p, o]) => p === path && (o?.method ?? 'GET') === method);

beforeEach(() => {
  routes = {};
  request.mockReset();
  request.mockImplementation(async (path: string, options: { method?: string; body?: unknown } = {}) => {
    if (path === '/devices') return { id: 'device-1' };
    const route = routes[path];
    if (!route) throw new ApiError('Not found.', 404, 'not_found');
    return route(options);
  });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => ({}) },
  });
});
afterEach(cleanup);

function room(revision = 0, seed?: CallRecordingView | null) {
  return (
    <CallRoom
      connection={{ ...connection, recording: seed }}
      name="Site"
      userId="host"
      onClose={() => {}}
      endCall={async () => ({})}
      recording={{ api: recordingApi('c1'), revision }}
    />
  );
}

it('lets the host start and stop a recording and shows a prominent live banner', async () => {
  let current: CallRecordingView | null = null;
  routes[STATUS] = ({ method, body }) => {
    if (method === 'POST') {
      expect(typeof body.retryKey).toBe('string');
      expect(body.retryKey.length).toBeGreaterThan(0);
      current = view({ state: 'recording', myConsent: 'granted', capturing: true, canStop: true });
      return { recording: current };
    }
    return { recording: current, canRecord: !current, available: true };
  };
  routes[`${STATUS}/stop`] = ({ body }) => {
    expect(body).toEqual({ recordingId: 'rec_1' });
    current = null;
    return { recording: view({ state: 'stopping', canStop: false }) };
  };
  render(room());
  expect(screen.getByText('Recording off')).toBeTruthy();
  openMore();
  fireEvent.click(await screen.findByRole('button', { name: 'Record call' }));
  const banner = await screen.findByRole('status', { name: /Recording/ });
  expect(banner.textContent).toContain('Recording');
  expect(banner.className).toContain('connect-recording-live');
  expect(banner.querySelector('.connect-recording-dot')).toBeTruthy();
  openMore();
  expect(screen.queryByRole('button', { name: 'Record call' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
  await waitFor(() => expect(sent(`${STATUS}/stop`)).toHaveLength(1));
  // Refetched after the action: nothing runs any more.
  openMore();
  await screen.findByRole('button', { name: 'Record call' });
  expect(screen.getByText('Recording off')).toBeTruthy();
});

it('hides the record button when recording is not configured or the viewer is not the host', async () => {
  routes[STATUS] = () => ({ recording: null, canRecord: true, available: false });
  const { unmount } = render(room());
  await waitFor(() => expect(sent(STATUS, 'GET')).toHaveLength(1));
  openMore();
  expect(screen.queryByRole('button', { name: 'Record call' })).toBeNull();
  unmount();
  routes[STATUS] = () => ({ recording: null, canRecord: false, available: true });
  render(room());
  await waitFor(() => expect(sent(STATUS, 'GET')).toHaveLength(2));
  openMore();
  expect(screen.queryByRole('button', { name: 'Record call' })).toBeNull();
});

it('shows the live recording indicator to existing and late participants without a consent prompt', async () => {
  const current = view({ state: 'recording', noticeOnly: true, myConsent: 'not_required', capturing: true });
  routes[STATUS] = () => ({ recording: current, canRecord: false, available: true });
  const { rerender } = render(room(0, current));
  const banner = await screen.findByRole('status', { name: /This call is being recorded/ });
  expect(banner.querySelector('.connect-recording-dot')).toBeTruthy();
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Withdraw consent' })).toBeNull();
  expect(sent(`${STATUS}/consent`)).toHaveLength(0);
  routes[STATUS] = () => ({ recording: null, canRecord: false, available: true });
  rerender(room(1));
  await waitFor(() => expect(screen.queryByText('This call is being recorded.')).toBeNull());
});

it('asks a participant for consent in the call, then lets them withdraw from the banner', async () => {
  let current = view();
  routes[STATUS] = () => ({ recording: current, canRecord: false, available: true });
  routes[`${STATUS}/consent`] = ({ body }) => {
    current =
      body.decision === 'granted'
        ? view({ state: 'recording', myConsent: 'granted', capturing: true })
        : view({ state: 'stopping', myConsent: 'declined' });
    return { recording: current };
  };
  render(room());
  const dialog = await screen.findByRole('alertdialog', { name: 'Someone wants to record this call' });
  expect(dialog.textContent).toMatch(/Nothing is recorded until everyone/);
  expect(dialog.textContent).toMatch(/cancels the recording for everyone/);
  expect(dialog.textContent).toMatch(/the recording stops/);
  expect(dialog.textContent).toMatch(/deleted after 10 days/);
  expect(screen.getByRole('status', { name: /Recording requested/ })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Consent to recording' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(sent(`${STATUS}/consent`)[0][1].body).toEqual({ recordingId: 'rec_1', decision: 'granted' });
  fireEvent.click(await screen.findByRole('button', { name: 'Withdraw consent' }));
  expect(screen.getByRole('status', { name: /^Recording\. / })).toBeTruthy();
  await waitFor(() => expect(sent(`${STATUS}/consent`)).toHaveLength(2));
  expect(sent(`${STATUS}/consent`)[1][1].body).toEqual({ recordingId: 'rec_1', decision: 'declined' });
});

it('refetches the recording status on call events', async () => {
  let current: CallRecordingView | null = null;
  routes[STATUS] = () => ({ recording: current, canRecord: false, available: true });
  const { rerender } = render(room(0));
  await waitFor(() => expect(sent(STATUS, 'GET')).toHaveLength(1));
  expect(screen.queryByRole('status', { name: /Recording/ })).toBeNull();
  current = view({ state: 'recording', myConsent: 'granted', capturing: true });
  rerender(room(1));
  await screen.findByRole('status', { name: /^Recording/ });
});

it('behaves as before without recording support, but shows a recording the join token reported', async () => {
  const { unmount } = render(
    <CallRoom connection={connection} name="Site" userId="host" onClose={() => {}} endCall={async () => ({})} />,
  );
  expect(screen.getByText('Recording off')).toBeTruthy();
  unmount();
  render(
    <CallRoom
      connection={{ ...connection, recording: view({ state: 'recording', myConsent: 'granted', capturing: true }) }}
      name="Site"
      userId="host"
      onClose={() => {}}
      endCall={async () => ({})}
    />,
  );
  expect(screen.getByRole('status', { name: /^Recording/ })).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
});

function joinCommand(tokens: unknown[]) {
  return vi.fn(async (path: string) => {
    if (path.endsWith('/token')) {
      const next = tokens.shift();
      if (next instanceof Error) throw next;
      return next;
    }
    return { calls: [call] };
  });
}

it('asks for consent before joining a recorded call and retries the token once', async () => {
  let current = view({ state: 'recording', capturing: true });
  routes[STATUS] = () => ({ recording: current, canRecord: false, available: true });
  routes[`${STATUS}/consent`] = ({ body }) => {
    expect(body).toEqual({ recordingId: 'rec_1', decision: 'granted' });
    current = view({ state: 'recording', capturing: true, myConsent: 'granted' });
    return { recording: current };
  };
  routes['/companies/c1/conversations/private/recordings'] = () => ({ recordings: [] });
  const command = joinCommand([
    new ApiError('Consent first.', 409, 'recording_consent_required'),
    { token: 'jwt', url: 'ws://localhost', call, canEnd: false, recording: current },
  ]);
  render(<Calls conversation="private" companyId="c1" command={command as never} prejoin={okPrejoin} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Join audio call' }));
  const dialog = await screen.findByRole('dialog', { name: 'This call is being recorded' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Consent to recording' }));
  await screen.findByRole('button', { name: 'Leave call' });
  expect(command.mock.calls.filter(([path]) => path.endsWith('/token'))).toHaveLength(2);
});

it('stays out of the call when the person declines the recording', async () => {
  routes[STATUS] = () => ({ recording: view({ state: 'recording', capturing: true }), canRecord: false, available: true });
  routes[`${STATUS}/consent`] = () => ({ recording: view({ state: 'recording', myConsent: 'declined' }) });
  routes['/companies/c1/conversations/private/recordings'] = () => ({ recordings: [] });
  const command = joinCommand([new ApiError('Consent first.', 409, 'recording_consent_required')]);
  render(<Calls conversation="private" companyId="c1" command={command as never} prejoin={okPrejoin} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Join audio call' }));
  const dialog = await screen.findByRole('dialog', { name: 'This call is being recorded' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Decline' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/cannot join this call while it is recorded/);
  expect(sent(`${STATUS}/consent`)[0][1].body).toEqual({ recordingId: 'rec_1', decision: 'declined' });
  expect(command.mock.calls.filter(([path]) => path.endsWith('/token'))).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Leave call' })).toBeNull();
});

const okPrejoin = vi.fn().mockResolvedValue({ ok: true, blocking: '', audioOnly: false, warning: '' });

// Integration (T034 + T044): a huddle join answers the consent question like
// any other join, and declining keeps the person out.
it('asks for recording consent before joining a huddle', async () => {
  const huddleStatus = '/companies/c1/calls/huddle1/recording';
  let current = view({ state: 'recording', capturing: true, callId: 'huddle1' });
  routes[huddleStatus] = () => ({ recording: current, canRecord: false, available: true });
  routes[`${huddleStatus}/consent`] = ({ body }) => {
    expect(body).toEqual({ recordingId: 'rec_1', decision: 'granted' });
    current = view({ state: 'recording', capturing: true, myConsent: 'granted', callId: 'huddle1' });
    return { recording: current };
  };
  routes['/companies/c1/conversations/room/recordings'] = () => ({ recordings: [] });
  const session = { id: 'huddle1', kind: 'audio', version: 1, state: 'active', mode: 'huddle' };
  const tokens: unknown[] = [
    new ApiError('Consent first.', 409, 'recording_consent_required'),
    { token: 'jwt', url: 'ws://localhost', call: session, canEnd: false, participant: { reservationId: 'rsv' } },
  ];
  const command = vi.fn(async (path: string, _body?: unknown, method?: string) => {
    if (path.endsWith('/huddle') && method === 'GET') return { voiceRoom: null, session: null, canJoin: true, canManage: false };
    if (path.endsWith('/huddle')) return { call: session, created: true, voiceRoom: null };
    if (path.endsWith('/token')) {
      const next = tokens.shift();
      if (next instanceof Error) throw next;
      return next;
    }
    return { calls: [] };
  });
  render(<Calls conversation="room" companyId="c1" command={command as never} prejoin={okPrejoin} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Start huddle' }));
  const dialog = await screen.findByRole('dialog', { name: 'This call is being recorded' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Consent to recording' }));
  await screen.findByRole('dialog', { name: 'Huddle' });
  expect(command.mock.calls.filter(([path]) => path.endsWith('/token'))).toHaveLength(2);
});

it('lists the room recordings with state, expiry, an authorized player and delete for the host', async () => {
  const soon = new Date(Date.now() + 10 * 86_400_000 - 60_000).toISOString();
  let rows: CallRecordingView[] = [
    view({ id: 'rec_ready', state: 'ready', myConsent: 'granted', canPlay: true, canDelete: true, mimeType: 'video/mp4', expiresAt: soon, readyAt: '2026-12-17T11:00:00Z' }),
    view({ id: 'rec_proc', state: 'processing', myConsent: 'granted' }),
  ];
  routes['/companies/c1/conversations/room/recordings'] = () => ({ recordings: rows });
  routes['/companies/c1/recordings/rec_ready'] = ({ method }) => {
    expect(method).toBe('DELETE');
    rows = rows.slice(1);
    return { recording: { ...rows[0], state: 'deleted' } };
  };
  render(<CallRecordings conversation="room" api={recordingApi('c1')} />);
  const list = await screen.findByRole('list', { name: 'Call recordings' });
  const items = within(list).getAllByRole('listitem');
  expect(items[0].textContent).toContain('Ready');
  expect(items[0].textContent).toMatch(/Deleted automatically in 10 days/);
  const player = items[0].querySelector('video')!;
  expect(player.getAttribute('src')).toBe('/api/companies/c1/recordings/rec_ready/play');
  const save = within(items[0]).getByRole('link', { name: /^Download: Recording/ });
  expect(save.getAttribute('href')).toBe('/api/companies/c1/recordings/rec_ready/play?download=1');
  expect(save.hasAttribute('download')).toBe(true);
  expect(within(items[1]).queryByRole('link')).toBeNull();
  expect(items[1].textContent).toContain('Processing');
  expect(items[1].querySelector('video,audio')).toBeNull();
  expect(within(items[1]).queryByRole('button', { name: /Delete/ })).toBeNull();
  fireEvent.click(within(items[0]).getByRole('button', { name: /^Delete recording/ }));
  fireEvent.click(await screen.findByRole('button', { name: /^Delete permanently/ }));
  await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
  expect(sent('/companies/c1/recordings/rec_ready', 'DELETE')).toHaveLength(1);
});

it('shows nothing when the server has no recordings route', async () => {
  const { container } = render(<CallRecordings conversation="room" api={recordingApi('c1')} />);
  await waitFor(() => expect(request).toHaveBeenCalled());
  expect(container.textContent).toBe('');
});

it('recovers from a failed company recording list, paginates and clears revoked results', async () => {
  const api = recordingApi('c1');
  routes['/companies/c1/recordings'] = () => { throw new ApiError('Unavailable', 503, 'unavailable'); };
  const { rerender } = render(<CallRecordings conversation={null} api={api} />);
  expect(await screen.findByText(/Could not load recordings/)).toBeTruthy();
  routes['/companies/c1/recordings'] = () => ({ recordings: [view({ state: 'ready', meetingTitle: 'Newer recording', canPlay: true })], nextCursor: 'page-2' });
  routes['/companies/c1/recordings?cursor=page-2'] = () => ({ recordings: [view({ id: 'rec_2', state: 'ready', meetingTitle: 'Older recording', canPlay: true })] });
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText(/Newer recording/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Load more recordings' }));
  expect(await screen.findByText(/Older recording/)).toBeTruthy();
  routes['/companies/c1/recordings'] = () => { throw new ApiError('Unavailable', 503, 'unavailable'); };
  rerender(<CallRecordings conversation={null} api={api} revision={1} />);
  expect(await screen.findByText(/Showing the last loaded results/)).toBeTruthy();
  expect(screen.getByText(/Older recording/)).toBeTruthy();
  routes['/companies/c1/recordings'] = () => { throw new ApiError('Forbidden', 403, 'forbidden'); };
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText(/access has ended/)).toBeTruthy();
  expect(screen.queryByText(/Older recording/)).toBeNull();
  expect(screen.queryByText(/Newer recording/)).toBeNull();
});

it('opens only recordings of the chosen occurrence through its authorized room route', async () => {
  routes['/companies/c1/conversations/room/recordings?occurrenceId=occ1'] = () => ({ recordings: [view({ state: 'ready', meetingTitle: 'Earlier meeting', canPlay: true })] });
  routes['/companies/c1/conversations/room/recordings?occurrenceId=occ2'] = () => ({ recordings: [] });
  const { rerender } = render(<OccurrenceCallRecordings company="c1" conversationId="room" occurrenceId="occ1" />);
  expect(await screen.findByText(/Earlier meeting/)).toBeTruthy();
  rerender(<OccurrenceCallRecordings company="c1" conversationId="room" occurrenceId="occ2" />);
  expect(screen.queryByText(/Earlier meeting/)).toBeNull();
  expect(await screen.findByText('No recordings are available.')).toBeTruthy();
});

// Fix round 1 (I2): a missed hint must not leave a stale banner on screen.
it('re-reads the recording without any hint, so capture always shows', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let state: CallRecordingView = view({ myConsent: 'granted' });
    routes[STATUS] = () => ({ recording: state, canRecord: false, available: true });
    render(room(0, state));
    await screen.findByRole('status', { name: /Recording requested/ });
    state = view({ state: 'recording', myConsent: 'granted', capturing: true });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await screen.findByRole('status', { name: /^Recording\. / })).toBeTruthy();
    state = view({ state: 'failed', reason: 'consent_withdrawn', myConsent: 'granted' });
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await screen.findByRole('status', { name: /^Recording failed/ })).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it('lists every recording of the company for an admin, with what was kept', async () => {
  routes['/companies/c1/recordings'] = () => ({
    recordings: [
      view({ id: 'rec_9', state: 'ready', canPlay: true, access: 'admin', meetingTitle: 'Budget review', mimeType: 'audio/mp4', durationMs: 120_000, keptUntil: '2026-12-17T10:05:00Z' }),
      view({ id: 'rec_10', state: 'failed', canPlay: false, access: 'admin', meetingTitle: 'Friday sync' }),
    ],
    adminsCanPlay: true,
  });
  render(<CompanyCallRecordings company="c1" />);
  const list = await screen.findByRole('list', { name: 'All call recordings' });
  expect(list.textContent).toMatch(/Budget review/);
  expect(list.textContent).toMatch(/2 min/);
  expect(list.textContent).toMatch(/withdrew consent; the rest was deleted/);
  expect(list.textContent).toMatch(/Company admin access/);
  expect(within(list).getByLabelText(/^Play Recording of Budget review/)).toBeTruthy();
  const failed = within(list).getByText('Failed').closest('li');
  expect(failed?.textContent).toContain('Friday sync');
  expect(failed?.textContent).not.toContain('Company admin access');
  expect(within(list).queryByLabelText(/^Play Recording of Friday sync/)).toBeNull();
  expect(within(screen.getByRole('region', { name: 'Recordings and recaps' })).getByRole('list')).toBe(list);
  expect(document.body.textContent).toMatch(/company admins can play recordings/);
});

it('opens the call recaps from the company recordings list (T046, admins outside the room)', async () => {
  routes['/companies/c1/recordings'] = () => ({
    recordings: [view({ id: 'rec_9', callId: 'call_9', state: 'ready', canPlay: true, access: 'admin', meetingTitle: 'Budget review', mimeType: 'audio/mp4' })],
    adminsCanPlay: true,
  });
  routes['/companies/c1/calls/call_9/recaps'] = () => ({ recaps: [], available: true });
  routes['/companies/c1/calls/call_9/recap-sources'] = () => ({ available: true, canCreate: false, transcripts: [], segments: [] });
  render(<CompanyCallRecordings company="c1" people={[{ id: 'host', name: 'Hosting Person' }]} />);
  const list = await screen.findByRole('list', { name: 'All call recordings' });
  fireEvent.click(within(list).getByRole('button', { name: /^Meeting recaps: Recording of Budget review/ }));
  expect(await screen.findByRole('dialog', { name: 'Meeting recap' })).toBeTruthy();
  await waitFor(() => expect(sent('/companies/c1/calls/call_9/recaps', 'GET').length).toBeGreaterThan(0));
});

it('offers no recap link in a room recordings list', async () => {
  routes['/companies/c1/conversations/room/recordings'] = () => ({ recordings: [view({ state: 'ready', canPlay: true })] });
  render(<CallRecordings conversation="room" api={recordingApi('c1')} />);
  await screen.findByRole('list', { name: 'Call recordings' });
  expect(screen.queryByRole('button', { name: /^Meeting recaps/ })).toBeNull();
});

it('lets an admin who could stop a recording also withdraw their own consent', async () => {
  const decisions: unknown[] = [];
  const running = view({ state: 'recording', myConsent: 'granted', capturing: true, canStop: true, canWithdraw: true });
  routes[STATUS] = () => ({ recording: running, canRecord: false, available: true });
  routes[STATUS + '/consent'] = ({ body }) => {
    decisions.push(body.decision);
    return { recording: view({ state: 'stopping', reason: 'consent_withdrawn', myConsent: 'declined' }) };
  };
  render(room(0, running));
  fireEvent.click(await screen.findByRole('button', { name: 'Withdraw consent' }));
  await waitFor(() => expect(decisions).toEqual(['declined']));
});
