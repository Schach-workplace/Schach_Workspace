// @vitest-environment happy-dom
// T037: the web guest page. E019 on the client: redeem, wait in the lobby
// with no call grant, join only after admission, end on revocation. The page
// also works with a server that does not know the link preview yet.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type GuestRoomProps = { children: unknown; token: string; audio: boolean; video: boolean; onConnected: () => void; onDisconnected: (reason?: number) => void; onError: (e: Error) => void };
const room = vi.hoisted(() => ({
  props: undefined as unknown as GuestRoomProps,
  permissions: { canPublish: true, canPublishSources: [1, 2] },
  microphone: vi.fn(async (_on: boolean) => {}),
  mediaRoom: { on: vi.fn().mockReturnThis(), off: vi.fn().mockReturnThis() },
  connection: 'connected',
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
  useConnectionState: () => room.connection,
  useIsSpeaking: () => false,
  GridLayout: () => null,
  VideoTrack: () => null,
  useTracks: () => [],
  RoomAudioRenderer: () => null,
  StartAudio: () => null,
  useTrackRefContext: () => ({ participant: { isLocal: true } }),
  isTrackReference: () => false,
}));
vi.mock('../calls/devices/CallDeviceControls', () => ({ CallDeviceControls: () => <p>device choice</p> }));

import GuestMeetingPage from './GuestMeeting';

const INVITE = 'cmg_' + '0123456789abcdef'.repeat(4);
const MEETING = {
  title: 'Supplier review',
  organizerName: 'Founder Rao',
  companyName: 'Acme',
  timeZone: 'UTC',
  localStart: '2027-01-01T10:00',
  startAt: '2027-01-01T10:00:00Z',
  endAt: '2027-01-01T11:00:00Z',
};

function sessionBody(state: string, callActive = false) {
  return {
    guest: { id: 'mgst_1', displayName: 'Sam', state, version: 1 },
    meeting: { ...MEETING, callActive, callKind: 'video' },
    pollAfterMs: 1000,
  };
}
const previewBody = (state = 'open') => ({ meeting: MEETING, state, opensAt: '2027-01-01T09:45:00Z', pollAfterMs: 60000 });
const grant = (more: object = {}) => json({ token: 'guest-jwt', url: 'wss://x/api/meeting-guest/calls/c/transport', expiresAt: '', call: { id: 'c', kind: 'video', state: 'active', version: 1 }, ...more });
const refusal = (code: string, status: number, more: object = {}) => json({ error: { code, message: 'server text' }, ...more }, status);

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
const callsTo = (path: string) => calls.filter((call) => call.url.endsWith(path));

const page = () => <GuestMeetingPage fetchImpl={fakeFetch} apiBase="" />;
async function askToJoin(name = 'Sam') {
  fireEvent.change(await screen.findByLabelText('Your name'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Ask to join' }));
}
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  calls = [];
  sessionStorage.clear();
  room.permissions.canPublishSources = [1, 2];
  room.connection = 'connected';
  room.microphone.mockClear();
  window.history.replaceState(null, '', `/#/meet?invite=${INVITE}`);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('joining', () => {
  it('reduces long waiting-room polling and still checks immediately after reconnecting', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    answer = (url) => url.endsWith('/preview') ? json(previewBody())
      : json({ ...sessionBody('waiting'), pollAfterMs: 3000 });
    try {
      render(page());
      await askToJoin();
      await screen.findByRole('heading', { name: 'Waiting for Founder to let you in' });
      await pass(60_000);
      const firstWindow = callsTo('/session').length;
      expect(firstWindow).toBe(20);
      await pass(30_000);
      expect(callsTo('/session')).toHaveLength(firstWindow + 5);
      await act(async () => { window.dispatchEvent(new Event('online')); });
      expect(callsTo('/session')).toHaveLength(firstWindow + 6);
    } finally {
      random.mockRestore();
    }
  });

  it('recovers the committed guest after the reply is lost and the invitation is reopened', async () => {
    answer = (url) => {
      if (url.endsWith('/preview')) return json({ ...previewBody(), retrySupported: true });
      if (url.endsWith('/redeem')) throw new TypeError('Network request failed');
      return json({}, 404);
    };
    render(page());
    await askToJoin();
    await waitFor(() => expect(callsTo('/redeem')).toHaveLength(1));
    const request = callsTo('/redeem')[0].body as { retrySecret: string };
    expect(request.retrySecret).toMatch(/^[a-f0-9]{64}$/);
    cleanup();
    window.history.replaceState(null, '', `/#/meet?invite=${INVITE}`);
    answer = (url) => url.endsWith('/redeem') ? json(sessionBody('waiting')) : refusal('invite_unavailable', 404);
    render(page());
    await screen.findByRole('heading', { name: 'Waiting for Founder to let you in' });
    expect(callsTo('/redeem')).toHaveLength(2);
    expect(callsTo('/redeem')[1].body).toEqual({ token: INVITE, retrySecret: request.retrySecret, recoverOnly: true });
    expect(callsTo('/preview')).toHaveLength(1);
    expect(sessionStorage.length).toBe(0);
  });
  it('shows the meeting before the name and sends the company', async () => {
    answer = (url) => {
      if (url.endsWith('/preview')) return json(previewBody());
      if (url.endsWith('/redeem') || url.endsWith('/session')) return json(sessionBody('waiting'));
      return json({}, 404);
    };
    render(page());
    expect(await screen.findByRole('heading', { name: 'Supplier review' })).toBeTruthy();
    expect(screen.getByText('Acme invites you to')).toBeTruthy();
    expect(screen.getByText(/Host: Founder Rao/)).toBeTruthy();
    expect(screen.getByText('Founder will let you in')).toBeTruthy();
    expect(calls).toEqual([{ url: '/api/meeting-guest/preview', method: 'POST', body: { token: INVITE } }]);
    fireEvent.click(screen.getByRole('button', { name: 'Ask to join' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Enter the name others will see.');
    expect(screen.getByLabelText('Your name').getAttribute('aria-invalid')).toBe('true');
    expect(calls).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Your company'), { target: { value: ' Vertex Lifts ' } });
    await askToJoin(' Sam ');
    expect(await screen.findByRole('heading', { name: 'Waiting for Founder to let you in' })).toBeTruthy();
    expect(callsTo('/redeem')[0].body).toEqual({ token: INVITE, displayName: 'Sam', company: 'Vertex Lifts' });
  });

  it('removes the invite from the address bar and redeems it into the lobby (server without the preview)', async () => {
    let state = 'waiting';
    answer = (url) => {
      if (url.endsWith('/redeem') || url.endsWith('/session')) return json(sessionBody(state, true));
      if (url.endsWith('/call/token')) return grant();
      return json({}, 404);
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(page());
    expect(window.location.hash).toBe('#/meet');
    expect(window.location.href).not.toContain(INVITE);
    expect(document.title).not.toContain(INVITE);
    expect(await screen.findByRole('heading', { name: 'You are invited to a meeting' })).toBeTruthy();
    expect(screen.queryByText('Supplier review')).toBeNull();
    // Such a server refuses a company, so the page does not ask for it.
    expect(screen.queryByLabelText('Your company')).toBeNull();
    expect(callsTo('/redeem')).toHaveLength(0);
    await askToJoin('  Sam ');
    expect(await screen.findByRole('heading', { name: 'Waiting for Founder to let you in' })).toBeTruthy();
    expect(screen.getByText('Supplier review')).toBeTruthy();
    expect(screen.getByText('Founder Rao')).toBeTruthy();
    expect(screen.getByText('Acme')).toBeTruthy();
    expect(screen.getByText('The host can see that Sam is asking. Keep this page open.')).toBeTruthy();
    expect(screen.getByText(/You will join with your microphone and camera off\./)).toBeTruthy();
    expect(callsTo('/redeem')[0]).toEqual({ url: '/api/meeting-guest/redeem', method: 'POST', body: { token: INVITE, displayName: 'Sam' } });
    expect(screen.getByText('Sam (guest)')).toBeTruthy();
    // No grant before admission: no way into the call, and no token request.
    expect(callsTo('/call/token')).toHaveLength(0);
    state = 'admitted';
    await pass(1100);
    const call = await screen.findByTestId('livekit');
    expect(call.getAttribute('data-token')).toBe('guest-jwt');
    expect(call.getAttribute('data-audio')).toBe('false');
    expect(screen.getByText('The host let you in')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Mic off/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
    // Every request went to a guest surface only.
    for (const c of calls) expect(c.url.startsWith('/api/meeting-guest/')).toBe(true);
    expect(callsTo('/call/token')).toHaveLength(1);
    await pass(5100);
    expect(screen.queryByText('The host let you in')).toBeNull();
  });

  it('starts with the microphone the guest switched on, and says when the camera is blocked', async () => {
    const stop = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async ({ video }: MediaStreamConstraints) => {
          if (video) throw Object.assign(new Error('no'), { name: 'NotAllowedError' });
          return { getTracks: () => [{ stop }] };
        },
      },
    });
    answer = (url) => {
      if (url.endsWith('/redeem') || url.endsWith('/session')) return json(sessionBody('admitted', true));
      return url.endsWith('/call/token') ? grant() : json({}, 404);
    };
    render(page());
    fireEvent.click(await screen.findByRole('button', { name: /^Video off/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('The camera is blocked in your browser.');
    fireEvent.click(screen.getByRole('button', { name: /^Mic off/ }));
    expect(await screen.findByRole('button', { name: /^Mic on/ })).toBeTruthy();
    expect(stop).toHaveBeenCalledTimes(1);
    await askToJoin();
    await screen.findByTestId('livekit');
    expect(room.props).toMatchObject({ audio: true, video: false });
  });

  it('tells a guest before joining that the meeting is written down, and nothing when it is not', async () => {
    const words = /This meeting is being written down\. What people of the company say .* What you say as a guest is not written down\./;
    answer = (url) => (url.endsWith('/preview') ? json({ ...previewBody(), minutes: true }) : json({}, 404));
    render(page());
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByText(/is deleted after/)).toBeNull();
    for (const minutes of [false, undefined, 'yes']) {
      cleanup();
      window.history.replaceState(null, '', `/#/meet?invite=${INVITE}`);
      answer = (url) => (url.endsWith('/preview') ? json({ ...previewBody(), minutes }) : json({}, 404));
      render(page());
      await screen.findByRole('heading', { name: 'Supplier review' });
      expect(screen.queryByText(/written down/)).toBeNull();
    }
  });

  it('lets a waiting guest leave directly from the lobby', async () => {
    answer = (url) => {
      if (url.endsWith('/redeem') || url.endsWith('/session')) return json(sessionBody('waiting', true));
      if (url.endsWith('/leave')) return json({ ok: true });
      return json({}, 404);
    };
    render(page());
    await askToJoin();
    fireEvent.click(await screen.findByRole('button', { name: 'Stop waiting' }));
    expect(await screen.findByRole('heading', { name: 'You left the meeting' })).toBeTruthy();
    expect(screen.queryByText('Supplier review')).toBeNull();
    expect(callsTo('/leave')).toHaveLength(1);
    expect(callsTo('/call/token')).toHaveLength(0);
  });

  it('checks the name first and gives every unusable link the same page', async () => {
    answer = (url) => (url.endsWith('/redeem') ? refusal('invite_unavailable', 404) : json({}, 404));
    render(page());
    fireEvent.click(await screen.findByRole('button', { name: 'Ask to join' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Enter the name others will see.');
    expect(callsTo('/redeem')).toHaveLength(0);
    await askToJoin('Mallory');
    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeTruthy();
    expect(screen.getByText('Ask the person who sent it for a new one.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask to join' })).toBeNull();
    // With the preview the same page comes before the name.
    cleanup();
    window.history.replaceState(null, '', `/#/meet?invite=${INVITE}`);
    answer = () => refusal('invite_unavailable', 404);
    render(page());
    expect(await screen.findByRole('heading', { name: 'This link no longer works' })).toBeTruthy();
  });

  it('lets a guest retry when the meeting is temporarily closed', async () => {
    answer = (url) => (url.endsWith('/redeem') ? refusal('meeting_not_open', 409) : json({}, 404));
    render(page());
    await askToJoin();
    expect(await screen.findByText('This meeting opens 15 minutes before it starts.')).toBeTruthy();
    answer = (url) => (url.endsWith('/redeem') || url.endsWith('/session') ? json(sessionBody('waiting')) : json({}, 404));
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('heading', { name: 'Waiting for Founder to let you in' })).toBeTruthy();
    expect(callsTo('/redeem').map((c) => c.body)).toEqual([{ token: INVITE, displayName: 'Sam' }, { token: INVITE, displayName: 'Sam' }]);
  });

  it('opens the form by itself when it is no longer too early', async () => {
    let state = 'too_early';
    answer = (url) => (url.endsWith('/preview') ? json(previewBody(state)) : json({}, 404));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(page());
    expect(await screen.findByRole('heading', { name: 'The meeting has not started' })).toBeTruthy();
    expect(screen.getByText(/This page will change by itself\./)).toBeTruthy();
    state = 'open';
    await pass(61_600);
    expect(await screen.findByRole('button', { name: 'Ask to join' })).toBeTruthy();
  });

  it('honours Retry-After and retries only an entry rejected before its write', async () => {
    let writes = 0;
    answer = (url) => {
      if (url.endsWith('/preview')) return json(previewBody());
      if (url.endsWith('/session')) return json(sessionBody('waiting'));
      if (url.endsWith('/redeem')) {
        writes++;
        if (writes === 1) return new Response(JSON.stringify({ error: { code: 'guest_entry_busy' } }), {
          status: 503, headers: { 'Retry-After': '2' },
        });
        return json(sessionBody('waiting'));
      }
      return json({}, 404);
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(page());
    await askToJoin();
    await pass(1500);
    expect(writes).toBe(1);
    await pass(1250);
    expect(writes).toBe(2);
    expect(await screen.findByRole('heading', { name: 'Waiting for Founder to let you in' })).toBeTruthy();
  });

  it('keeps what was typed when the internet is gone', async () => {
    answer = (url) => {
      if (url.endsWith('/preview')) return json(previewBody());
      throw new Error('offline');
    };
    render(page());
    await askToJoin();
    expect((await screen.findByRole('alert')).textContent).toContain('Check the connection');
    expect((screen.getByLabelText('Your name') as HTMLInputElement).value).toBe('Sam');
  });
});

describe('answers of the host', () => {
  it('ends the page when the guest is removed or the link is revoked (server without a reason)', async () => {
    let ended = false;
    answer = (url) => {
      if (url.endsWith('/redeem')) return json(sessionBody('waiting'));
      if (url.endsWith('/session')) return ended ? refusal('guest_session_ended', 401) : json(sessionBody('waiting'));
      return json({}, 404);
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(page());
    await askToJoin();
    await screen.findByRole('heading', { name: 'Waiting for Founder to let you in' });
    ended = true;
    await pass(1100);
    expect(await screen.findByRole('heading', { name: 'Your access to this meeting has ended' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Ask/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Close this page' })).toBeTruthy();
  });

  it('lets a rejected guest ask one more time, then says that it is over', async () => {
    window.history.replaceState(null, '', '/#/meet');
    let session = () => refusal('guest_session_ended', 401, { ended: { reason: 'rejected', canAskAgain: true, blocked: false } });
    answer = (url) => {
      if (url.endsWith('/session')) return session();
      if (url.endsWith('/ask-again')) return json(sessionBody('waiting'));
      return json({}, 404);
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(page());
    expect(await screen.findByRole('heading', { name: 'The host did not let you in' })).toBeTruthy();
    expect(screen.getByText(/You can ask one more time/)).toBeTruthy();
    session = () => json(sessionBody('waiting'));
    fireEvent.click(screen.getByRole('button', { name: 'Ask again' }));
    expect(await screen.findByRole('heading', { name: 'Waiting for Founder to let you in' })).toBeTruthy();
    session = () => refusal('guest_session_ended', 401, { ended: { reason: 'rejected', canAskAgain: false, blocked: true } });
    await pass(1100);
    expect(await screen.findByRole('heading', { name: 'You cannot join this meeting' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Ask/ })).toBeNull();
  });

  it('says after five minutes that nobody answered and reminds the host only when the server can', async () => {
    window.history.replaceState(null, '', '/#/meet');
    let reminder: object | undefined;
    const waiting = () => json({ ...sessionBody('waiting'), pollAfterMs: 60000, ...(reminder ? { reminder } : {}) });
    answer = (url) => (url.endsWith('/session') || url.endsWith('/remind') ? waiting() : json({}, 404));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(page());
    await screen.findByRole('heading', { name: 'Waiting for Founder to let you in' });
    await pass(5 * 60_000 + 100);
    expect(await screen.findByRole('heading', { name: 'Nobody has answered yet' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Stop waiting' })).toBeTruthy();
    reminder = { left: 3, nextAt: '2027-01-01T10:00:00Z' };
    await pass(60_100);
    fireEvent.click(await screen.findByRole('button', { name: 'Ask again' }));
    expect(await screen.findByText('We told the host again. Keep this page open.')).toBeTruthy();
    expect(callsTo('/remind')).toHaveLength(1);
  });

  it('continues an existing guest session after a reload without an invite', async () => {
    window.history.replaceState(null, '', '/#/meet');
    answer = (url) => (url.endsWith('/session') ? json(sessionBody('admitted', false)) : json({}, 404));
    render(page());
    expect(await screen.findByText('You are in. Waiting for the host to start')).toBeTruthy();
    expect(calls[0].url).toBe('/api/meeting-guest/session');
    // The meeting chat is there while the guest waits.
    expect(screen.queryByRole('heading', { name: 'More' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Meeting chat' }));
    expect(screen.getByRole('heading', { name: 'More' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share and sound' })).toBeNull();
  });

  it('asks for the link when there is neither a link nor a session', async () => {
    window.history.replaceState(null, '', '/#/meet');
    answer = () => refusal('guest_unauthenticated', 401);
    render(page());
    expect(await screen.findByRole('heading', { name: 'Open your meeting link again' })).toBeTruthy();
  });
});

describe('in the meeting', () => {
  it('joins automatically when a member reaches the media room after admission', async () => {
    window.history.replaceState(null, '', '/#/meet');
    let hostPresent = false;
    answer = (url) => {
      if (url.endsWith('/session')) return json(sessionBody('admitted', true));
      if (url.endsWith('/call/token')) return hostPresent ? grant({ token: 'admitted-guest' }) : refusal('meeting_host_absent', 409);
      return json({}, 404);
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(page());
    expect(await screen.findByText('You are in. Waiting for the host to start')).toBeTruthy();
    expect(callsTo('/call/token')).toHaveLength(1);
    hostPresent = true;
    await pass(1100);
    expect(await screen.findByTestId('livekit')).toBeTruthy();
    expect(room.props).toMatchObject({ token: 'admitted-guest', audio: false, video: false });
    expect(callsTo('/call/token')).toHaveLength(2);
  });

  it('tells about a recording in the lobby and in the call without asking for consent, and keeps the sign', async () => {
    const session = sessionBody('admitted', true);
    answer = (url) => {
      if (url.endsWith('/redeem') || url.endsWith('/session')) return json({ ...session, meeting: { ...session.meeting, recording: 'recording' } });
      if (url.endsWith('/call/token')) return grant();
      return url.endsWith('/leave') ? json({ ok: true }) : json({}, 404);
    };
    render(page());
    await askToJoin();
    expect(await screen.findByText('This meeting is being recorded.')).toBeTruthy();
    expect(await screen.findByTestId('livekit')).toBeTruthy();
    expect(screen.getByText('This meeting is being recorded.')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls.some((call) => call.url.includes('/consent'))).toBe(false);
    expect(screen.getByRole('button', { name: 'Leave' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByText('This meeting is being recorded.')).toBeNull();
    expect(screen.getByText('Recording')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Leave meeting' }));
    expect(await screen.findByRole('heading', { name: 'You left the meeting' })).toBeTruthy();
    expect(screen.queryByTestId('livekit')).toBeNull();
  });

  it('raises and lowers the hand', async () => {
    window.history.replaceState(null, '', '/#/meet');
    answer = (url) => {
      if (url.endsWith('/session')) return json(sessionBody('admitted', true));
      if (url.endsWith('/call/token')) return grant();
      return url.includes('/hands/') ? json({ ok: true }) : json({}, 404);
    };
    render(page());
    fireEvent.click(await screen.findByRole('button', { name: 'Raise hand' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Lower hand' }));
    expect(await screen.findByRole('button', { name: 'Raise hand' })).toBeTruthy();
    expect(calls.filter((c) => c.url.includes('/hands/')).map((c) => c.url)).toEqual(['/api/meeting-guest/hands/raise', '/api/meeting-guest/hands/lower']);
  });

  it('offers sharing only while the live guest permissions allow it', async () => {
    room.permissions.canPublishSources = [1, 2, 3, 4];
    answer = (url) => {
      if (url.endsWith('/redeem') || url.endsWith('/session')) return json(sessionBody('admitted', true));
      if (url.endsWith('/call/token')) return grant({ publishSources: ['camera', 'microphone', 'screen_share', 'screen_share_audio'] });
      return json({}, 404);
    };
    const { rerender } = render(page());
    await askToJoin();
    fireEvent.click(await screen.findByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: 'Share and sound' }));
    expect(await screen.findByRole('button', { name: 'Share screen' })).toBeTruthy();
    expect(screen.getByText('device choice')).toBeTruthy();
    room.permissions.canPublishSources = [1, 2];
    rerender(page());
    expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
  });

  it('says that the connection is cut and that it comes back by itself', async () => {
    window.history.replaceState(null, '', '/#/meet');
    answer = (url) => (url.endsWith('/session') ? json(sessionBody('admitted', true)) : url.endsWith('/call/token') ? grant() : json({}, 404));
    render(page());
    await screen.findByTestId('livekit');
    expect(screen.getByText('Connecting…')).toBeTruthy();
    act(() => room.props.onConnected());
    expect(await screen.findByText('You joined as a guest')).toBeTruthy();
    room.connection = 'reconnecting';
    act(() => room.props.onConnected());
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(await screen.findByText('No connection. Trying again…')).toBeTruthy();
    expect(screen.getByTestId('livekit')).toBeTruthy();
  });

  it('gives LiveKit one error handler for the whole meeting', async () => {
    // LiveKitRoom connects again for a new handler, and that stops a repair of the link that is under way.
    window.history.replaceState(null, '', '/#/meet');
    answer = (url) => (url.endsWith('/session') ? json(sessionBody('admitted', true)) : url.endsWith('/call/token') ? grant() : json({}, 404));
    render(page());
    await screen.findByTestId('livekit');
    act(() => room.props.onConnected());
    const { onError } = room.props;
    act(() => onError(new Error('no route')));
    expect(await screen.findByText('The connection to the meeting did not work.')).toBeTruthy();
    expect(room.props.onError).toBe(onError);
  });

  it('joins again when LiveKit itself said goodbye while it reconnected', async () => {
    window.history.replaceState(null, '', '/#/meet');
    const tokens = ['first', 'second'];
    answer = (url) => (url.endsWith('/session') ? json(sessionBody('admitted', true)) : url.endsWith('/call/token') ? grant({ token: tokens.shift() }) : json({}, 404));
    render(page());
    await screen.findByTestId('livekit');
    act(() => room.props.onConnected());
    await screen.findByText('You joined as a guest');
    // Both come before the page is drawn again, as on a slow phone
    act(() => {
      for (const [event, listener] of room.mediaRoom.on.mock.calls) if (event === 'reconnecting') listener();
      room.props.onDisconnected(1);
    });
    await waitFor(() => expect(room.props.token).toBe('second'));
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
      return url.endsWith('/call/token') ? grant() : json({}, 404);
    };
    render(page());
    await screen.findByTestId('livekit');
    expect(await screen.findByText(/The host asks you to unmute\./)).toBeTruthy();
    // Nothing was sent on the guest's behalf before it chose to unmute.
    expect(callsTo('/media')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Unmute me' }));
    await waitFor(() => expect(screen.queryByText(/The host asks you to unmute\./)).toBeNull());
    expect(callsTo('/media')[0]).toEqual({ url: '/api/meeting-guest/media', method: 'POST', body: { action: 'unmute' } });
    expect(room.microphone).toHaveBeenCalledWith(true);
  });

  it('T039: joins again by itself when a host muted the guest after the token was issued', async () => {
    window.history.replaceState(null, '', '/#/meet');
    const issued = [
      ['old', ['microphone', 'camera']],
      ['fresh', ['camera']],
    ];
    answer = (url) => {
      if (url.endsWith('/session')) return json(sessionBody('admitted', true));
      if (url.endsWith('/call/token')) {
        const next = issued.shift();
        return next ? grant({ token: next[0], publishSources: next[1] }) : refusal('meeting_ended', 409);
      }
      return json({}, 404);
    };
    render(page());
    await screen.findByTestId('livekit');
    expect(room.props).toMatchObject({ token: 'old', audio: false, video: false });
    act(() => {
      room.props.onDisconnected(12);
      room.props.onError(new Error('{"error":{"code":"call_token_outdated"}}'));
    });
    await waitFor(() => expect(room.props.token).toBe('fresh'));
    expect(room.props).toMatchObject({ audio: false, video: false });
    // No failed-join message for the refused token, and never a raw one.
    expect(screen.queryByText(/call_token_outdated/)).toBeNull();
    expect(screen.queryByText(/The connection to the meeting did not work/)).toBeNull();
    // Refused for good: out of the call, with the reason.
    act(() => room.props.onDisconnected(undefined));
    expect(await screen.findByRole('heading', { name: 'The meeting has ended' })).toBeTruthy();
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
      if (url.endsWith('/breakouts/token')) return moving-- > 0 ? refusal('breakout_moving', 409) : grant({ token: 'room-jwt', call });
      if (url.endsWith('/call/token')) return grant({ token: 'main-jwt', call });
      return json({}, 404);
    };
    // The page spreads its questions by chance. Here the middle of the range: the steps of this test are as
    // long as the longest wait, and by chance the last one came too late.
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(page());
    await askToJoin();
    expect((await screen.findByTestId('livekit')).getAttribute('data-token')).toBe('main-jwt');
    expect(callsTo('/call/token')[0].body).toEqual({ breakouts: true });
    expect(screen.getByTestId('livekit').getAttribute('data-audio')).toBe('false');
    act(() => room.props.onConnected()); // Reports the muted microphone.
    breakout = { ...MAIN, open: true, place: 'room', roomId: 'r1', roomName: 'Suppliers', generation: 3, announcements: [{ id: 'n', text: 'Two minutes left', authorName: 'Hana' }] };
    // A connected guest reconciles on the next staggered eight-second poll.
    for (let i = 0; i < 10; i++) await pass(1050);
    await waitFor(() => expect(screen.getByTestId('livekit').getAttribute('data-token')).toBe('room-jwt'));
    expect(callsTo('/breakouts/token').map((c) => c.body)).toEqual([
      { roomId: 'r1', generation: 3 },
      { roomId: 'r1', generation: 3 },
    ]);
    expect(screen.getByTestId('livekit').getAttribute('data-audio')).toBe('false');
    expect(screen.getByText('Breakout room: Suppliers')).toBeTruthy();
    expect(screen.getByText(/Two minutes left/)).toBeTruthy();
    // The rooms close: the old transport ends and the guest is back in main.
    breakout = MAIN;
    act(() => room.props.onDisconnected(4)); // Removed from the room.
    await pass(1100);
    await waitFor(() => expect(screen.getByTestId('livekit').getAttribute('data-token')).toBe('main-jwt'));
    expect(screen.queryByText(/Breakout room:/)).toBeNull();
  });

  it('comes back to the main room when an older answer is still on its way', async () => {
    const MAIN = { open: false, place: 'main', roomId: '', roomName: '', generation: 0, closesAt: null, serverTime: '2027-01-01T10:00:00Z', announcements: [] };
    const ROOM = { ...MAIN, open: true, place: 'room', roomId: 'r1', roomName: 'Suppliers', generation: 3 };
    let breakout: Record<string, unknown> = ROOM;
    let held: ((answer: Response) => void) | undefined;
    let hold = false;
    const session = () => json({ ...sessionBody('admitted', true), breakout });
    answer = (url) => {
      if (url.endsWith('/session') && hold) {
        hold = false;
        return new Promise<Response>((resolve) => (held = resolve)) as unknown as Response;
      }
      if (url.endsWith('/redeem') || url.endsWith('/session')) return session();
      const call = { id: 'c', kind: 'audio', state: 'active', version: 1 };
      if (url.endsWith('/breakouts/token')) return grant({ token: 'room-jwt', call });
      if (url.endsWith('/call/token')) return grant({ token: 'main-jwt', call });
      return json({}, 404);
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(page());
    await askToJoin();
    expect((await screen.findByTestId('livekit')).getAttribute('data-token')).toBe('room-jwt');
    // The page asks where the guest is, and the answer is from before the rooms closed.
    const old = session();
    hold = true;
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(held).toBeTruthy());
    breakout = MAIN;
    act(() => room.props.onDisconnected(4)); // Removed from the room.
    await act(async () => held!(old));
    await waitFor(() => expect(screen.getByTestId('livekit').getAttribute('data-token')).toBe('main-jwt'));
    expect(screen.queryByText(/The connection ended/)).toBeNull();
  });
});
