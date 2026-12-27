// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const request = vi.fn();
const host = vi.hoisted(() => ({
  value: null as null | { active: boolean; open: (input: unknown) => boolean },
  open: vi.fn(() => true),
}));
vi.mock('./WorkspaceCallHost', () => ({ useWorkspaceCallHost: () => host.value }));
vi.mock('../data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/api')>()),
  request: (...args: unknown[]) => request(...args),
}));
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  LiveKitRoom: ({ children, audio }: { children: React.ReactNode; audio: boolean }) => (
    <div data-microphone={String(audio)}>{children}</div>
  ),
  GridLayout: () => null,
  ParticipantTile: () => null,
  useTracks: () => [],
  RoomAudioRenderer: () => null,
  ControlBar: () => null,
  useRemoteParticipants: () => [],
  useLocalParticipant: () => ({ localParticipant: { identity: 'local', name: 'Bob' }, isMicrophoneEnabled: true, isCameraEnabled: false }),
  useIsMuted: () => false,
  useMaybeRoomContext: () => undefined,
  useTrackRefContext: () => ({}),
  isTrackReference: () => true,
}));

// The company socket (T015) is driven by the test: hints and status changes.
const realtime = vi.hoisted(() => {
  const hints = new Set<(hint: { kind: string; conversationId: string; eventKind?: string }) => void>();
  const statuses = new Set<(status: string) => void>();
  const state = {
    status: 'connecting',
    released: 0,
    hint(kind: string, conversationId = 'other-room') {
      for (const listener of [...hints]) listener({ kind: 'changed', conversationId, eventKind: kind });
    },
    setStatus(status: string) {
      state.status = status;
      for (const listener of [...statuses]) listener(status);
    },
    reset() {
      hints.clear();
      statuses.clear();
      state.status = 'connecting';
      state.released = 0;
    },
    lease: () => ({
      connection: {
        get status() {
          return state.status;
        },
        onHint(listener: never) {
          hints.add(listener);
          return () => hints.delete(listener);
        },
        onStatus(listener: never) {
          statuses.add(listener);
          return () => statuses.delete(listener);
        },
      },
      release() {
        state.released++;
      },
    }),
  };
  return state;
});
vi.mock('./realtime', () => ({ acquireRealtime: () => realtime.lease() }));

import { ApiError } from '../data/api';
import IncomingCallHost from './IncomingCallHost';

const invitation = {
  id: 'call-1',
  conversationId: 'dm',
  kind: 'audio',
  state: 'active',
  version: 1,
  createdBy: 'alice',
  createdAt: '2026-12-15T10:00:00Z',
  callerName: 'Alice Example',
};
let incoming: unknown[] = [];
let token: () => Promise<unknown>;
let answer: () => Promise<unknown>;
let decline: () => Promise<unknown>;
let poll: (path: string, options: { signal?: AbortSignal }) => Promise<unknown>;
// The call room is lazy-loaded; a cold import can exceed the default 1s under load.
const ROOM_LOAD = { timeout: 4000 };
const calls = (suffix: string) =>
  request.mock.calls.filter(([path]) => String(path).endsWith(suffix));

beforeEach(() => {
  realtime.reset();
  host.value = null;
  host.open.mockReset().mockReturnValue(true);
  incoming = [];
  token = async () => ({
    token: 'jwt',
    url: 'wss://rtc.test',
    call: invitation,
    canEnd: false,
    participant: { reservationId: 'rsv-1', state: 'accepted' },
  });
  answer = async () => ({ call: invitation, participant: { reservationId: 'rsv-1', state: 'accepted' } });
  decline = async () => ({ ok: true, id: 'call-1' });
  poll = async (path) => ({ calls: path === '/companies/c1/calls/incoming' ? incoming : [] });
  request.mockReset();
  request.mockImplementation(async (path: string, options: { signal?: AbortSignal } = {}) => {
    if (path.endsWith('/calls/incoming')) return poll(path, options);
    if (path === '/devices') return { id: 'device-1' };
    if (path.endsWith('/token')) return token();
    if (path.endsWith('/answer')) return answer();
    if (path.endsWith('/participant')) return { duplicate: false };
    if (path.endsWith('/decline')) return decline();
    // T042: not a meeting's call.
    if (path.endsWith('/breakouts')) throw new ApiError('Not found.', 404, 'not_found');
    throw new Error('unexpected ' + path);
  });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn() },
  });
});
afterEach(() => {
  cleanup();
  // Restore spies first: restoring after useRealTimers would reinstate a fake.
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (document as { visibilityState?: string }).visibilityState;
});

function setVisibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}
async function tick(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}
// With setInterval faked, waitFor only retries on DOM mutations; timer
// assertions instead wait one real macrotask for the poll to settle.
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

function renderOnTasks() {
  return render(
    <>
      <main>
        <h1>Tasks</h1>
        <button type="button">Create task</button>
      </main>
      <IncomingCallHost company="c1" userId="bob" />
    </>,
  );
}
function hint(kind: string, company = 'c1', user = 'bob') {
  act(() => {
    window.dispatchEvent(new CustomEvent('schach-work-event', { detail: { company, user, kind } }));
  });
}
async function ringing() {
  return screen.findByRole('alertdialog', { name: 'Incoming voice call' });
}

it('rings from an arbitrary route as soon as a call_started hint arrives', async () => {
  renderOnTasks();
  await waitFor(() => expect(calls('/calls/incoming')).toHaveLength(1));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  incoming = [invitation];
  hint('message_created');
  hint('call_started', 'other-company');
  await act(async () => {});
  expect(calls('/calls/incoming')).toHaveLength(1);
  hint('call_started');
  const dialog = await ringing();
  expect(dialog.textContent).toContain('Alice Example');
  // The route underneath stays mounted; the modal prompt only hides it from AT.
  expect(screen.getByRole('heading', { name: 'Tasks', hidden: true })).toBeTruthy();
});

it('keeps polling for invitations while the user works elsewhere', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  renderOnTasks();
  await waitFor(() => expect(calls('/calls/incoming')).toHaveLength(1));
  incoming = [invitation];
  await act(async () => {
    vi.advanceTimersByTime(3000);
  });
  await ringing();
});

it('hands an answered call to the workspace and does not mount a second media room', async () => {
  host.value = { active: false, open: host.open };
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Answer voice call' }));
  await waitFor(() => expect(host.open).toHaveBeenCalledTimes(1));
  expect(host.open).toHaveBeenCalledWith({
    company: 'c1',
    userId: 'bob',
    conversationId: 'dm',
    name: 'Alice Example',
    groupCall: false,
    connection: expect.objectContaining({
      token: 'jwt',
      deviceId: 'device-1',
      call: expect.objectContaining({ id: 'call-1' }),
      participant: expect.objectContaining({ reservationId: 'rsv-1' }),
    }),
  });
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(screen.queryByRole('dialog', { name: 'Voice call' })).toBeNull();
});

it('does not poll or ring over an active workspace call even before media connects', async () => {
  host.value = { active: true, open: host.open };
  incoming = [invitation];
  renderOnTasks();
  await settle();
  expect(calls('/calls/incoming')).toHaveLength(0);
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('exposes an accessible alert dialog and moves focus to Answer, then restores it', async () => {
  renderOnTasks();
  const before = screen.getByRole('button', { name: 'Create task' });
  before.focus();
  incoming = [{ ...invitation, kind: 'video', conversationName: 'Site coordination' }];
  hint('call_started');
  const dialog = await screen.findByRole('alertdialog', { name: 'Incoming video call' });
  const described = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');
  expect(described?.textContent).toBe('Alice Example is calling · Site coordination');
  const answer = screen.getByRole('button', { name: 'Answer video call' });
  await waitFor(() => expect(document.activeElement).toBe(answer));
  expect(screen.getByRole('img', { name: 'Schach Engineers' }).getAttribute('src')).toBe('/meeting-brand.webp');
  expect(screen.getByRole('button', { name: 'Answer with voice only' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Decline call' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Decline call' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(before));
});

it('answers the original video call with the local camera off without requesting camera permission', async () => {
  host.value = { active: false, open: host.open };
  const videoInvitation = { ...invitation, kind: 'video', conversationName: 'Site coordination' };
  incoming = [videoInvitation];
  token = async () => ({ token: 'jwt', url: 'wss://rtc.test', call: videoInvitation, canEnd: false });
  const query = vi.fn(async () => ({ state: 'granted' }));
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query } });
  try {
    renderOnTasks();
    await screen.findByRole('alertdialog', { name: 'Incoming video call' });
    fireEvent.click(screen.getByRole('button', { name: 'Answer with voice only' }));
    await waitFor(() => expect(host.open).toHaveBeenCalledTimes(1));
    expect(query).toHaveBeenCalledExactlyOnceWith({ name: 'microphone' });
    expect(host.open).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Site coordination',
      groupCall: true,
      connection: expect.objectContaining({
        call: expect.objectContaining({ id: videoInvitation.id, kind: 'video' }),
        prejoin: expect.objectContaining({ audioOnly: true, warning: '' }),
      }),
    }));
    expect(calls('/answer')).toHaveLength(1);
    expect(calls('/token')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  } finally {
    delete (navigator as { permissions?: unknown }).permissions;
  }
});

it('declines through the existing route, announces it and stays dismissed', async () => {
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Decline call' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(calls('/companies/c1/calls/call-1/decline')[0][1]).toMatchObject({ method: 'POST' });
  expect(screen.getByRole('status', { name: 'Incoming call announcements' }).textContent).toBe('Declined voice call from Alice Example.');
  // A poll racing the decline still lists the call; it must not ring again.
  hint('call_started');
  await waitFor(() => expect(calls('/calls/incoming').length).toBeGreaterThan(1));
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('ignores Escape: declining needs the Decline button', async () => {
  incoming = [invitation];
  renderOnTasks();
  const dialog = await ringing();
  const answer = screen.getByRole('button', { name: 'Answer voice call' });
  await waitFor(() => expect(document.activeElement).toBe(answer));
  fireEvent.keyDown(answer, { key: 'Escape' });
  await act(async () => {});
  expect(screen.getByRole('alertdialog')).toBe(dialog);
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(calls('/decline')).toHaveLength(0);
});

it('keeps a live ring through a transient server error', async () => {
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  poll = async () => {
    throw new ApiError('Service unavailable.', 503, 'unavailable');
  };
  hint('call_started');
  await waitFor(() => expect(calls('/calls/incoming').length).toBeGreaterThan(1));
  await act(async () => {});
  expect(screen.getByRole('alertdialog', { name: 'Incoming voice call' })).toBeTruthy();
  expect(screen.getByRole('status', { name: 'Incoming call announcements', hidden: true }).textContent).toBe('');
});

it('backs off on repeated errors up to 30 s and resets after a success', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const armed = vi.spyOn(globalThis, 'setInterval');
  let failing = true;
  poll = async () => {
    if (failing) throw new ApiError('Cannot reach the server.', 0, 'network');
    return { calls: [] };
  };
  renderOnTasks();
  // Only the host's poll timers (anything else would be sub-second).
  const delays = () =>
    armed.mock.calls.map(([, ms]) => ms).filter((ms) => (ms ?? 0) >= 1000);
  await settle();
  expect(delays()).toEqual([3000, 6000]);
  for (const [wait, expected] of [
    [6000, [3000, 6000, 12000]],
    [12000, [3000, 6000, 12000, 24000]],
    [24000, [3000, 6000, 12000, 24000, 30000]],
  ] as const) {
    await tick(wait);
    await settle();
    expect(delays()).toEqual(expected);
  }
  const before = calls('/calls/incoming').length;
  await tick(30000);
  await settle();
  expect(calls('/calls/incoming')).toHaveLength(before + 1);
  expect(delays()).toHaveLength(5);
  failing = false;
  await tick(30000);
  await settle();
  expect(delays()).toEqual([3000, 6000, 12000, 24000, 30000, 3000]);
});

it.each([401, 403])('stops polling and announces it after HTTP %i', async (status) => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  poll = async () => {
    throw new ApiError('Sign in again.', status, 'unauthenticated');
  };
  await tick(3000);
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(screen.getByRole('status', { name: 'Incoming call announcements' }).textContent).toBe(
    'Incoming call alerts stopped. Reload the workspace to resume them.',
  );
  const after = calls('/calls/incoming').length;
  await tick(60000);
  hint('call_started');
  await act(async () => {});
  expect(calls('/calls/incoming')).toHaveLength(after);
  expect(vi.getTimerCount()).toBe(0);
});

it('stops polling while the tab is hidden and resumes when it is visible again', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  renderOnTasks();
  await waitFor(() => expect(calls('/calls/incoming')).toHaveLength(1));
  setVisibility('hidden');
  await tick(30000);
  hint('call_started');
  await act(async () => {});
  expect(calls('/calls/incoming')).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
  incoming = [invitation];
  setVisibility('visible');
  await ringing();
  expect(calls('/calls/incoming')).toHaveLength(2);
});

it('aborts the in-flight poll and leaves no timer on unmount', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const slow = deferred();
  let signal: AbortSignal | undefined;
  poll = async (_path, options) => {
    signal = options.signal;
    return slow.promise;
  };
  const { unmount } = renderOnTasks();
  await waitFor(() => expect(signal).toBeDefined());
  unmount();
  expect(signal?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it('does not carry one company’s invitation into another after a switch', async () => {
  incoming = [invitation];
  const other = deferred();
  const { rerender } = render(<IncomingCallHost key="c1" company="c1" userId="bob" />);
  await ringing();
  poll = async (path) =>
    path === '/companies/c2/calls/incoming' ? other.promise : { calls: incoming };
  rerender(<IncomingCallHost key="c2" company="c2" userId="bob" />);
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await waitFor(() => expect(calls('/companies/c2/calls/incoming')).toHaveLength(1));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await act(async () => other.resolve({ calls: [] }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('coalesces hints during a slow poll into one follow-up request', async () => {
  const slow = deferred();
  let first = true;
  poll = async () => {
    if (first) {
      first = false;
      return slow.promise;
    }
    return { calls: incoming };
  };
  renderOnTasks();
  await waitFor(() => expect(calls('/calls/incoming')).toHaveLength(1));
  hint('call_started');
  hint('call_started');
  hint('call_ended');
  await act(async () => {});
  expect(calls('/calls/incoming')).toHaveLength(1);
  incoming = [invitation];
  await act(async () => slow.resolve({ calls: [] }));
  await ringing();
  expect(calls('/calls/incoming')).toHaveLength(2);
});

it.each([
  ['a poll', false],
  ['a call hint', true],
])('dismisses when %s shows the call answered on another device', async (_name, byHint) => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  incoming = [];
  if (byHint) hint('call_started');
  else await tick(3000);
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(screen.getByRole('status', { name: 'Incoming call announcements' }).textContent).toBe(
    'The voice call from Alice Example stopped ringing.',
  );
  expect(calls('/decline')).toHaveLength(0);
});

it('keeps ringing and reports a decline that could not reach the server', async () => {
  incoming = [invitation];
  decline = async () => {
    throw new ApiError('Cannot reach the server.', 0, 'network');
  };
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Decline call' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toBe('Cannot reach the server.');
  expect(screen.getByRole('alertdialog')).toBeTruthy();
});

it('answers with this browser device and opens the call from any route', async () => {
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Answer voice call' }));
  const room = await screen.findByRole('dialog', { name: 'Voice call' }, ROOM_LOAD);
  expect(room.textContent).toContain('Alice Example');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(calls('/companies/c1/calls/call-1/token')[0][1]).toMatchObject({
    method: 'POST',
    body: { deviceId: 'device-1', lifecycleReports: true },
  });
  expect(calls('/companies/c1/calls/call-1/answer')[0][1]).toMatchObject({
    body: { deviceId: 'device-1', lifecycleReports: true },
  });
  // T028: the answer reservation is taken before the join token.
  const order = request.mock.calls.map(([path]) => String(path));
  expect(order.indexOf('/companies/c1/calls/call-1/answer')).toBeGreaterThan(-1);
  expect(order.indexOf('/companies/c1/calls/call-1/answer')).toBeLessThan(
    order.indexOf('/companies/c1/calls/call-1/token'),
  );
  // While this tab is in a call, a second invitation does not ring over it.
  incoming = [{ ...invitation, id: 'call-2' }];
  hint('call_started');
  await act(async () => {});
  expect(screen.queryByRole('alertdialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Leave call' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Voice call' })).toBeNull());
  // Leaving is reported once, for this device's reservation.
  await waitFor(() => expect(calls('/calls/call-1/participant')).toHaveLength(1));
  expect(calls('/calls/call-1/participant')[0][1]).toMatchObject({
    method: 'POST',
    body: { deviceId: 'device-1', reservationId: 'rsv-1', seq: 1, event: 'left', reason: 'user_left' },
  });
});

it('stops ringing without joining when another device of the person answered first', async () => {
  incoming = [invitation];
  answer = async () => {
    throw new ApiError('Answered elsewhere.', 409, 'answered_elsewhere');
  };
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Answer voice call' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(calls('/token')).toHaveLength(0);
  expect(screen.queryByRole('dialog', { name: 'Voice call' })).toBeNull();
  expect(screen.getByRole('status', { name: 'Incoming call announcements' }).textContent).toBe(
    'The call from Alice Example was answered on another device.',
  );
});

it("says so when a meeting's call keeps the person in the lobby", async () => {
  incoming = [invitation];
  answer = async () => {
    throw new ApiError('You are in the lobby. The host will let you in.', 409, 'meeting_lobby_waiting');
  };
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Answer voice call' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(calls('/token')).toHaveLength(0);
  expect(screen.getByRole('status', { name: 'Incoming call announcements' }).textContent).toBe('You are in the lobby. The host will let you in.');
});

it('says the call is full and lets the person try again when a seat frees (T041.03)', async () => {
  incoming = [invitation];
  const full = 'This call is full (50 people). You can join when someone leaves.';
  answer = async () => {
    throw new ApiError(full, 409, 'call_full');
  };
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Answer voice call' }));
  expect(await screen.findByText(full)).toBeTruthy();
  expect(calls('/token')).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Answer voice call' })).toBeTruthy();
});

it('clears a late invitation the caller already cancelled without opening a call', async () => {
  incoming = [invitation];
  token = async () => {
    throw new ApiError('Not found.', 404, 'not_found');
  };
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Answer voice call' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(screen.queryByRole('dialog', { name: 'Voice call' })).toBeNull();
  expect(screen.getByRole('status', { name: 'Incoming call announcements' }).textContent).toBe(
    'The call from Alice Example is no longer available.',
  );
});

it.each(['call_ended', 'call_missed'])(
  'dismisses the ringing dialog when %s arrives while it rings',
  async (kind) => {
    incoming = [invitation];
    renderOnTasks();
    await ringing();
    incoming = [];
    hint(kind);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByRole('status', { name: 'Incoming call announcements' }).textContent).toBe(
      'The voice call from Alice Example stopped ringing.',
    );
    expect(calls('/decline')).toHaveLength(0);
  },
);

it('still rings visually when the browser blocks autoplay', async () => {
  const resume = vi.fn().mockRejectedValue(new DOMException('blocked', 'NotAllowedError'));
  const close = vi.fn().mockResolvedValue(undefined);
  class BlockedAudio {
    state = 'suspended';
    currentTime = 0;
    destination = {};
    resume = resume;
    close = close;
    createOscillator = vi.fn();
    createGain = vi.fn();
  }
  vi.stubGlobal('AudioContext', BlockedAudio);
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  await waitFor(() => expect(resume).toHaveBeenCalled());
  expect(screen.getByRole('button', { name: 'Answer voice call' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Decline call' }));
  await waitFor(() => expect(close).toHaveBeenCalled());
});

it('still rings visually when the audio context cannot be created', async () => {
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        throw new DOMException('no audio', 'NotSupportedError');
      }
    },
  );
  incoming = [invitation];
  renderOnTasks();
  await ringing();
});

it('plays the ring when audio is allowed and stops it once answered', async () => {
  const start = vi.fn();
  const close = vi.fn().mockResolvedValue(undefined);
  const node = () => ({ connect: (next: unknown) => next, frequency: { value: 0 }, gain: { value: 0 }, start, stop: vi.fn() });
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = close;
      createOscillator = node;
      createGain = node;
    },
  );
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  await waitFor(() => expect(start).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Answer voice call' }));
  await screen.findByRole('dialog', { name: 'Voice call' }, ROOM_LOAD);
  expect(close).toHaveBeenCalled();
});

it('explains when this browser cannot join calls but still allows declining', async () => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  const answer = screen.getByRole('button', { name: 'Answer voice call' }) as HTMLButtonElement;
  expect(answer.disabled).toBe(true);
  expect(screen.getByText(/can’t use the microphone/)).toBeTruthy();
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Decline call' })),
  );
});

it('uses the shared preflight, so an insecure origin cannot answer even with media APIs present', async () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'isSecureContext');
  Object.defineProperty(globalThis, 'isSecureContext', { configurable: true, value: false });
  try {
    incoming = [invitation];
    renderOnTasks();
    await ringing();
    const answer = screen.getByRole('button', { name: 'Answer voice call' }) as HTMLButtonElement;
    expect(answer.disabled).toBe(true);
    expect(screen.getByText(/can’t use the microphone/)).toBeTruthy();
  } finally {
    if (had) Object.defineProperty(globalThis, 'isSecureContext', had);
    else delete (globalThis as { isSecureContext?: boolean }).isSecureContext;
  }
});

it('polls at once when the company socket reports a call in any room (T015)', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  renderOnTasks();
  await waitFor(() => expect(calls('/calls/incoming')).toHaveLength(1));
  incoming = [invitation];
  act(() => realtime.hint('message_created'));
  await settle();
  expect(calls('/calls/incoming')).toHaveLength(1);
  act(() => realtime.hint('call_started'));
  await ringing();
  expect(calls('/calls/incoming')).toHaveLength(2);
});

it('relaxes polling while the company socket is open and restores 3 s when it drops (T015)', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  renderOnTasks();
  await waitFor(() => expect(calls('/calls/incoming')).toHaveLength(1));
  act(() => realtime.setStatus('open'));
  await tick(3000);
  await settle();
  expect(calls('/calls/incoming')).toHaveLength(1);
  await tick(12000);
  await settle();
  expect(calls('/calls/incoming')).toHaveLength(2);
  act(() => realtime.setStatus('closed'));
  await tick(3000);
  await settle();
  expect(calls('/calls/incoming')).toHaveLength(3);
});

it('releases the company socket when it stops (T015)', async () => {
  const { unmount } = renderOnTasks();
  await waitFor(() => expect(calls('/calls/incoming')).toHaveLength(1));
  unmount();
  expect(realtime.released).toBe(1);
});

it('opens the answered call muted when the microphone is blocked', async () => {
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: { query: async () => ({ state: 'denied' }) },
  });
  try {
    incoming = [invitation];
    renderOnTasks();
    await ringing();
    fireEvent.click(screen.getByRole('button', { name: /Answer/ }));
    const room = await screen.findByRole('dialog', { name: 'Voice call' }, ROOM_LOAD);
    expect(room.textContent).toMatch(/You joined muted/);
    expect(room.querySelector('[data-microphone="false"]')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls('/answer')).toHaveLength(1);
    expect(calls('/token')).toHaveLength(1);
  } finally {
    delete (navigator as { permissions?: unknown }).permissions;
  }
});

// T044: a recording waiting for this person's consent is answered on the
// ringing sheet before the join token; declining keeps them out.
function recordingRoutes(onConsent: (decision: string) => void) {
  const base = request.getMockImplementation()!;
  let decided = '';
  const view = (myConsent: string) => ({
    id: 'rec_1',
    callId: 'call-1',
    conversationId: 'dm',
    state: 'recording',
    myConsent,
    capturing: true,
    canStop: false,
    canPlay: false,
  });
  request.mockImplementation(async (path: string, options: { body?: { decision?: string } } = {}) => {
    if (path === '/companies/c1/calls/call-1/recording')
      return { recording: view(decided || 'pending'), canRecord: false, available: true };
    if (path === '/companies/c1/calls/call-1/recording/consent') {
      decided = options.body?.decision ?? '';
      onConsent(decided);
      return { recording: view(decided) };
    }
    return base(path, options as never);
  });
  let first = true;
  const granted = token;
  token = async () => {
    if (first) {
      first = false;
      throw new ApiError('Consent first.', 409, 'recording_consent_required');
    }
    return granted();
  };
}

it('asks for recording consent before joining and retries the token once (T044)', async () => {
  const decisions: string[] = [];
  recordingRoutes((decision) => decisions.push(decision));
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Answer voice call' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Consent to recording' }));
  await screen.findByRole('dialog', { name: 'Voice call' }, ROOM_LOAD);
  expect(decisions).toEqual(['granted']);
  expect(calls('/companies/c1/calls/call-1/token')).toHaveLength(2);
  expect(await screen.findByRole('status', { name: /^Recording\. / })).toBeTruthy();
});

it('stays out of a recorded call the person declines (T044)', async () => {
  const decisions: string[] = [];
  recordingRoutes((decision) => decisions.push(decision));
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Answer voice call' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Decline' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(decisions).toEqual(['declined']);
  expect(calls('/companies/c1/calls/call-1/token')).toHaveLength(1);
  expect(screen.queryByRole('dialog', { name: 'Voice call' })).toBeNull();
  expect(document.body.textContent).toMatch(/cannot join this call while it is recorded/);
});

// Fix round 1 (I4): hiding the tab with the consent sheet open neither loses
// the answer nor stops later calls from ringing.
it('keeps the consent sheet while the tab is hidden and rings again afterwards (T044)', async () => {
  const decisions: string[] = [];
  recordingRoutes((decision) => decisions.push(decision));
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Answer voice call' }));
  await screen.findByRole('button', { name: 'Consent to recording' });
  const visible = (state: string) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
  };
  try {
    visible('hidden');
    visible('visible');
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(decisions).toEqual(['declined']));
    incoming = [{ ...invitation, id: 'call-2', callerName: 'Priya' }];
    act(() => realtime.hint('call_started'));
    await screen.findByText(/Priya is calling/);
  } finally {
    visible('visible');
  }
});
