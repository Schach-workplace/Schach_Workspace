// @vitest-environment happy-dom
// T037: the web guest page. E019 on the client: redeem, wait in the lobby
// with no call grant, join only after admission, end on revocation.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type GuestRoomProps = { children: unknown; token: string; audio: boolean; video: boolean; onDisconnected: (reason?: number) => void; onError: (e: Error) => void };
const room = vi.hoisted(() => ({
  props: undefined as unknown as GuestRoomProps,
  permissions: { canPublish: true, canPublishSources: [1, 2] },
  microphone: vi.fn(async () => {}),
}));
vi.mock('@livekit/components-react', () => ({
  LiveKitRoom: (props: GuestRoomProps) => {
    room.props = props;
    return (
      <div data-testid="livekit" data-token={props.token}>
        {props.children as never}
      </div>
    );
  },
  useLocalParticipantPermissions: () => room.permissions,
  useLocalParticipant: () => ({ localParticipant: { setMicrophoneEnabled: room.microphone, setCameraEnabled: async () => {} } }),
  GridLayout: () => null,
  VideoTrack: () => null,
  useTracks: () => [],
  RoomAudioRenderer: () => null,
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
  window.history.replaceState(null, '', `/#/meet?invite=${INVITE}`);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: '  Sam ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue to the lobby' }));
  expect(await screen.findByText('Waiting for the organizer to let you in…')).toBeTruthy();
  expect(calls[0]).toEqual({ url: '/api/meeting-guest/redeem', method: 'POST', body: { token: INVITE, displayName: 'Sam' } });
  expect(screen.getByText('Sam (guest)')).toBeTruthy();
  // No grant before admission: no join button, and no token request.
  expect(screen.queryByRole('button', { name: 'Join call' })).toBeNull();
  state = 'admitted';
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100);
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Join call' }));
  const room = await screen.findByTestId('livekit');
  expect(room.getAttribute('data-token')).toBe('guest-jwt');
  // Guests never get a screen-share or chat control.
  expect(JSON.parse(screen.getByTestId('controls').textContent ?? '{}')).toMatchObject({ screenShare: false, chat: false });
  // Every request went to a guest surface only.
  for (const c of calls) expect(c.url.startsWith('/api/meeting-guest/')).toBe(true);
  expect(calls.filter((c) => c.url.endsWith('/call/token'))).toHaveLength(1);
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
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe('This meeting link is not valid. Ask the organizer for a new one.'),
  );
});

it('continues an existing guest session after a reload without an invite', async () => {
  window.history.replaceState(null, '', '/#/meet');
  answer = (url) => (url.endsWith('/session') ? json(sessionBody('admitted', false)) : json({}, 404));
  render(<GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />);
  expect(await screen.findByText('You are in. Waiting for the organizer to start the meeting…')).toBeTruthy();
  expect(calls[0].url).toBe('/api/meeting-guest/session');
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
  fireEvent.click(await screen.findByRole('button', { name: 'Join call' }));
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
  fireEvent.click(await screen.findByRole('button', { name: 'Join call' }));
  await screen.findByTestId('livekit');
  expect(room.props).toMatchObject({ token: 'old', audio: true, video: true });
  act(() => {
    room.props.onDisconnected(12);
    room.props.onError(new Error('{"error":{"code":"call_token_outdated"}}'));
  });
  await waitFor(() => expect(room.props.token).toBe('fresh'));
  expect(room.props).toMatchObject({ audio: false, video: true });
  // No failed-join message for the refused token (the T040 live panel's own
  // request is not answered by this fake server).
  expect(screen.queryByText(/call_token_outdated/)).toBeNull();
  // Refused for good: back to the lobby with the reason.
  refuse = true;
  act(() => room.props.onDisconnected(undefined));
  expect(await screen.findByText(/The host ended this meeting/)).toBeTruthy();
  expect(screen.queryByTestId('livekit')).toBeNull();
});
