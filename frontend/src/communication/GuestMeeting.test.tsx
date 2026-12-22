// @vitest-environment happy-dom
// T037: the web guest page. E019 on the client: redeem, wait in the lobby
// with no call grant, join only after admission, end on revocation.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type GuestRoomProps = { children: unknown; token: string; audio: boolean; video: boolean; onConnected: () => void; onDisconnected: (reason?: number) => void; onError: (e: Error) => void };
const room = vi.hoisted(() => ({
  props: undefined as unknown as GuestRoomProps,
  permissions: { canPublish: true, canPublishSources: [1, 2] },
  microphone: vi.fn(async () => {}),
  mediaRoom: { on: vi.fn(), off: vi.fn() },
}));
vi.mock('@livekit/components-react', () => ({
  LiveKitRoom: (props: GuestRoomProps) => {
    room.props = props;
    return (
      <div data-testid="livekit" data-token={props.token} data-audio={String(props.audio)}>
        {props.children as never}
      </div>
    );
  },
  useLocalParticipantPermissions: () => room.permissions,
  useMaybeRoomContext: () => room.mediaRoom,
  useLocalParticipant: () => ({ isMicrophoneEnabled: false, isCameraEnabled: true, localParticipant: { setMicrophoneEnabled: room.microphone, setCameraEnabled: async () => {} } }),
  GridLayout: () => null,
  VideoTrack: () => null,
  useTracks: () => [],
  RoomAudioRenderer: () => null,
  StartAudio: () => null,
  ControlBar: ({ controls }: { controls: Record<string, boolean> }) => (
    <p data-testid="controls">{JSON.stringify(controls)}</p>
  ),
  useTrackRefContext: () => ({ participant: { isLocal: true } }),
  isTrackReference: () => false,
}));

import GuestMeetingPage from './GuestMeeting';

const INVITE = 'cmg_' + '0123456789abcdef'.repeat(4);

function sessionBody(state: string, callActive = false) {
  return {
    guest: { id: 'mgst_1', displayName: 'Sam', state, version: 1 },
    meeting: {
      title: 'Supplier review',
      organizerName: 'Founder',
      companyName: 'Acme',
      timeZone: 'UTC',
      localStart: '2027-01-01T10:00',
      startAt: '2027-01-01T10:00:00Z',
      endAt: '2027-01-01T11:00:00Z',
      callActive,
      callKind: 'video',
    },
    pollAfterMs: 1000,
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

let calls: { url: string; method: string; body: unknown }[] = [];
let answer: (url: string, method: string) => Response;
const fakeFetch = (async (url: string, init: RequestInit = {}) => {
  const method = init.method ?? 'GET';
  calls.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : undefined });
  return answer(url, method);
}) as unknown as typeof fetch;

beforeEach(() => {
  calls = [];
  room.permissions.canPublishSources = [1, 2];
  window.history.replaceState(null, '', `/#/meet?invite=${INVITE}`);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('shows a recording notice in the lobby and during the guest call without asking for consent', async () => {
  const session = sessionBody('admitted', true);
  answer = (url) => {
    if (url.endsWith('/redeem') || url.endsWith('/session')) return json({ ...session, meeting: { ...session.meeting, recording: 'recording' } });
    if (url.endsWith('/call/token')) return json({ token: 'guest-jwt', url: 'wss://x/api/meeting-guest/calls/c/transport', expiresAt: '', call: { id: 'c', kind: 'video', state: 'active', version: 1 } });
    return json({}, 404);
  };
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue to the lobby' }));
  expect(await screen.findByText('This meeting is being recorded.')).toBeTruthy();
  expect(await screen.findByTestId('livekit')).toBeTruthy();
  expect(screen.getByText('This meeting is being recorded.')).toBeTruthy();
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(calls.some(call => call.url.includes('/consent'))).toBe(false);
});

it('removes the invite from the address bar and redeems it into the lobby', async () => {
  let state = 'waiting';
  answer = (url) => {
    if (url.endsWith('/redeem') || url.endsWith('/session')) return json(sessionBody(state, true));
    if (url.endsWith('/call/token'))
      return json({ token: 'guest-jwt', url: 'wss://x/api/meeting-guest/calls/c/transport', expiresAt: '', call: { id: 'c', kind: 'video', state: 'active', version: 1 } });
    return json({}, 404);
  };
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  expect(window.location.hash).toBe('#/meet');
  expect(window.location.href).not.toContain(INVITE);
  expect(screen.getByRole('heading', { name: 'Join a meeting' })).toBeTruthy();
  expect(screen.getByText('Meetings', { exact: true })).toBeTruthy();
  expect(screen.queryByText('Supplier review')).toBeNull();
  expect(calls).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: '  Sam ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue to the lobby' }));
  expect(await screen.findByText('Waiting for the organizer to let you in…')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Supplier review' })).toBeTruthy();
  expect(screen.getByText('Meeting time (your local time)')).toBeTruthy();
  expect(screen.getByText('Founder', { exact: true })).toBeTruthy();
  expect(screen.getByText('Acme', { exact: true })).toBeTruthy();
  expect(screen.getByText('Keep this page open. You’ll enter automatically once you’re admitted and the meeting is ready.')).toBeTruthy();
  expect(screen.getByText('You’ll join with your microphone and camera off.')).toBeTruthy();
  expect(calls[0]).toEqual({ url: '/api/meeting-guest/redeem', method: 'POST', body: { token: INVITE, displayName: 'Sam' } });
  expect(screen.getByText('Sam (guest)')).toBeTruthy();
  // No grant before admission: no join button, and no token request.
  expect(screen.queryByRole('button', { name: 'Join call' })).toBeNull();
  state = 'admitted';
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100);
  });
  const room = await screen.findByTestId('livekit');
  expect(room.getAttribute('data-token')).toBe('guest-jwt');
  expect(room.getAttribute('data-audio')).toBe('false');
  expect(screen.queryByRole('button', { name: 'Join call' })).toBeNull();
  // The raw LiveKit buttons stay off. Workspace gates its own share control.
  expect(JSON.parse(screen.getByTestId('controls').textContent ?? '{}')).toMatchObject({ screenShare: false, chat: false });
  expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
  // Every request went to a guest surface only.
  for (const c of calls) expect(c.url.startsWith('/api/meeting-guest/')).toBe(true);
  expect(calls.filter((c) => c.url.endsWith('/call/token'))).toHaveLength(1);
});

it('lets a waiting guest leave directly from the lobby', async () => {
  answer = (url) => {
    if (url.endsWith('/redeem') || url.endsWith('/session')) return json(sessionBody('waiting', true));
    if (url.endsWith('/leave')) return json({ ok: true });
    return json({}, 404);
  };
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue to the lobby' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Leave' }));
  expect(await screen.findByRole('heading', { name: 'Meeting ended' })).toBeTruthy();
  expect(screen.getByText('You left the meeting.')).toBeTruthy();
  expect(screen.queryByText('Supplier review')).toBeNull();
  expect(calls.filter((call) => call.url.endsWith('/leave'))).toHaveLength(1);
  expect(calls.some((call) => call.url.endsWith('/call/token'))).toBe(false);
});

it('offers sharing only while the live guest permissions allow it', async () => {
  const session = sessionBody('admitted', true);
  room.permissions.canPublishSources = [1, 2, 3, 4];
  answer = (url) => {
    if (url.endsWith('/redeem') || url.endsWith('/session')) return json(session);
    if (url.endsWith('/call/token')) return json({ token: 'guest-jwt', url: 'wss://x/t', expiresAt: '', publishSources: ['camera', 'microphone', 'screen_share', 'screen_share_audio'], call: { id: 'c', kind: 'video', state: 'active', version: 1 } });
    return json({}, 404);
  };
  const { rerender } = render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue to the lobby' }));
  expect(await screen.findByRole('button', { name: 'Share screen' })).toBeTruthy();
  room.permissions.canPublishSources = [1, 2];
  rerender(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
});

it('ends the page when the guest is removed or the link is revoked', async () => {
  let ended = false;
  answer = (url) => {
    if (url.endsWith('/redeem')) return json(sessionBody('waiting'));
    if (url.endsWith('/session'))
      return ended
        ? json({ error: { code: 'guest_session_ended', message: 'x' } }, 401)
        : json(sessionBody('waiting'));
    return json({}, 404);
  };
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue to the lobby' }));
  await screen.findByText('Waiting for the organizer to let you in…');
  ended = true;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100);
  });
  expect((await screen.findByRole('alert')).textContent).toBe('Your access to this meeting has ended.');
  expect(screen.getByText('You can close this page.')).toBeTruthy();
});

it('answers every unusable link the same way and checks the name first', async () => {
  answer = () => json({ error: { code: 'invite_unavailable', message: 'server text' } }, 404);
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  fireEvent.click(screen.getByRole('button', { name: 'Continue to the lobby' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Enter the name others will see.');
  expect(calls).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Mallory' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue to the lobby' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Ask the organizer for a new link if the meeting is still open.');
  expect(screen.getByRole('heading', { name: 'Guest link unavailable' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Continue to the lobby' })).toBeNull();
});

it('lets a guest retry when the meeting is temporarily closed', async () => {
  answer = () => json({ error: { code: 'meeting_not_open', message: 'server text' } }, 409);
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue to the lobby' }));
  expect((await screen.findByRole('alert')).textContent).toContain('This meeting opens 15 minutes before it starts.');
  expect(screen.getByRole('button', { name: 'Continue to the lobby' })).toBeTruthy();
});

it('continues an existing guest session after a reload without an invite', async () => {
  window.history.replaceState(null, '', '/#/meet');
  answer = (url) => (url.endsWith('/session') ? json(sessionBody('admitted', false)) : json({}, 404));
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  expect(await screen.findByText('You are in. Waiting for the organizer to start the meeting…')).toBeTruthy();
  expect(calls[0].url).toBe('/api/meeting-guest/session');
});

it('joins automatically when a member reaches the media room after admission', async () => {
  window.history.replaceState(null, '', '/#/meet');
  let hostPresent = false;
  answer = (url) => {
    if (url.endsWith('/session')) return json(sessionBody('admitted', true));
    if (url.endsWith('/call/token')) {
      if (!hostPresent) return json({ error: { code: 'meeting_host_absent', message: 'Wait for the host.' } }, 409);
      return json({ token: 'admitted-guest', url: 'wss://x/t', expiresAt: '', call: { id: 'c', kind: 'video', state: 'active', version: 1 } });
    }
    return json({}, 404);
  };
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  expect(await screen.findByText('You are in. Waiting for the organizer to start the meeting…')).toBeTruthy();
  expect(calls.filter((call) => call.url.endsWith('/call/token'))).toHaveLength(1);
  hostPresent = true;
  await act(async () => void (await vi.advanceTimersByTimeAsync(1100)));
  expect(await screen.findByTestId('livekit')).toBeTruthy();
  expect(room.props).toMatchObject({ token: 'admitted-guest', audio: false, video: false });
  expect(calls.filter((call) => call.url.endsWith('/call/token'))).toHaveLength(2);
});

it('T039: a muted guest unmutes only by its own click, through the guest media route', async () => {
  window.history.replaceState(null, '', '/#/meet');
  let muted = true;
  answer = (url) => {
    if (url.endsWith('/session'))
      return json({
        ...sessionBody('admitted', true),
        moderation: { audioMuted: muted, canUnmute: true, unmuteRequested: true, videoStopped: false, locked: false, ended: false },
      });
    if (url.endsWith('/media')) {
      muted = false;
      return json({ changed: true });
    }
    if (url.endsWith('/call/token'))
      return json({ token: 'guest-jwt', url: 'wss://x/api/meeting-guest/calls/c/transport', expiresAt: '', call: { id: 'c', kind: 'video', state: 'active', version: 1 } });
    return json({}, 404);
  };
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  await screen.findByTestId('livekit');
  expect(await screen.findByText(/The host asks you to unmute\./)).toBeTruthy();
  // Nothing was sent on the guest's behalf before it chose to unmute.
  expect(calls.some((c) => c.url.endsWith('/media'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Unmute me' }));
  await waitFor(() => expect(screen.queryByText(/The host asks you to unmute\./)).toBeNull());
  expect(calls.find((c) => c.url.endsWith('/media'))).toEqual({
    url: '/api/meeting-guest/media',
    method: 'POST',
    body: { action: 'unmute' },
  });
  expect(room.microphone).toHaveBeenCalledWith(true);
});

it('T039: joins again by itself when a host muted the guest after the token was issued', async () => {
  window.history.replaceState(null, '', '/#/meet');
  const issued = [
    ['old', ['microphone', 'camera']],
    ['fresh', ['camera']],
  ];
  let refuse = false;
  answer = (url) => {
    if (url.endsWith('/session')) return json(sessionBody('admitted', true));
    if (url.endsWith('/call/token')) {
      const next = issued.shift();
      if (!next || refuse) return json({ error: { code: 'meeting_ended', message: 'The host ended this meeting for everyone.' } }, 409);
      return json({ token: next[0], publishSources: next[1], url: 'wss://x/t', expiresAt: '', call: { id: 'c', kind: 'video', state: 'active', version: 1 } });
    }
    return json({}, 404);
  };
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  await screen.findByTestId('livekit');
  expect(room.props).toMatchObject({ token: 'old', audio: false, video: false });
  act(() => {
    room.props.onDisconnected(12);
    room.props.onError(new Error('{"error":{"code":"call_token_outdated"}}'));
  });
  await waitFor(() => expect(room.props.token).toBe('fresh'));
  expect(room.props).toMatchObject({ audio: false, video: false });
  // No failed-join message for the refused token (the T040 live panel's own
  // request is not answered by this fake server).
  expect(screen.queryByText(/call_token_outdated/)).toBeNull();
  // Refused for good: back to the lobby with the reason.
  refuse = true;
  act(() => room.props.onDisconnected(undefined));
  expect(await screen.findByText(/The host ended this meeting/)).toBeTruthy();
  expect(screen.queryByTestId('livekit')).toBeNull();
});

// T042: the guest goes where the host puts it, with its microphone as it was,
// and never asks for a room it was not given.
it('follows the host into a breakout room and back', async () => {
  const MAIN = { open: false, place: 'main', roomId: '', roomName: '', generation: 0, closesAt: null, serverTime: '2027-01-01T10:00:00Z', announcements: [] };
  let breakout: Record<string, unknown> = MAIN;
  let moving = 1;
  answer = (url) => {
    if (url.endsWith('/redeem') || url.endsWith('/session')) return json({ ...sessionBody('admitted', true), breakout });
    const call = { id: 'c', kind: 'audio', state: 'active', version: 1 };
    if (url.endsWith('/breakouts/token')) {
      if (moving-- > 0) return json({ error: { code: 'breakout_moving', message: 'One moment.' } }, 409);
      return json({ token: 'room-jwt', url: 'wss://x/room', expiresAt: '', call });
    }
    if (url.endsWith('/call/token')) return json({ token: 'main-jwt', url: 'wss://x/main', expiresAt: '', call });
    return json({}, 404);
  };
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue to the lobby' }));
  expect((await screen.findByTestId('livekit')).getAttribute('data-token')).toBe('main-jwt');
  expect(calls.find((c) => c.url.endsWith('/call/token'))?.body).toEqual({ breakouts: true });
  expect(screen.getByTestId('livekit').getAttribute('data-audio')).toBe('false');
  act(() => room.props.onConnected()); // Reports the muted microphone.
  breakout = { ...MAIN, open: true, place: 'room', roomId: 'r1', roomName: 'Suppliers', generation: 3, announcements: [{ id: 'n', text: 'Two minutes left', authorName: 'Hana' }] };
  for (let i = 0; i < 4; i++)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1050);
    });
  await waitFor(() => expect(screen.getByTestId('livekit').getAttribute('data-token')).toBe('room-jwt'));
  expect(calls.filter((c) => c.url.endsWith('/breakouts/token')).map((c) => c.body)).toEqual([
    { roomId: 'r1', generation: 3 },
    { roomId: 'r1', generation: 3 },
  ]);
  expect(screen.getByTestId('livekit').getAttribute('data-audio')).toBe('false');
  expect(screen.getByText('Breakout room: Suppliers')).toBeTruthy();
  expect(screen.getByText(/Two minutes left/)).toBeTruthy();
  // The rooms close: the old transport ends and the guest is back in main.
  breakout = MAIN;
  act(() => room.props.onDisconnected(4)); // Removed from the room.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100);
  });
  await waitFor(() => expect(screen.getByTestId('livekit').getAttribute('data-token')).toBe('main-jwt'));
  expect(screen.queryByText(/Breakout room:/)).toBeNull();
});
