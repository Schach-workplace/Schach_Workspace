// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  useIsMuted: () => false,
  useTrackRefContext: () => ({}),
  isTrackReference: () => true,
}));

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
let decline: () => Promise<unknown>;
// The call room is lazy-loaded; a cold import can exceed the default 1s under load.
const ROOM_LOAD = { timeout: 4000 };
const calls = (suffix: string) =>
  request.mock.calls.filter(([path]) => String(path).endsWith(suffix));

beforeEach(() => {
  incoming = [];
  token = async () => ({ token: 'jwt', url: 'wss://rtc.test', call: invitation, canEnd: false });
  decline = async () => ({ ok: true, id: 'call-1' });
  request.mockReset();
  request.mockImplementation(async (path: string) => {
    if (path === '/companies/c1/calls/incoming') return { calls: incoming };
    if (path === '/devices') return { id: 'device-1' };
    if (path.endsWith('/token')) return token();
    if (path.endsWith('/decline')) return decline();
    throw new Error('unexpected ' + path);
  });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn() },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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
  expect(screen.getByRole('button', { name: 'Decline call' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Decline call' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(before));
});

it('declines through the existing route, announces it and stays dismissed', async () => {
  incoming = [invitation];
  renderOnTasks();
  await ringing();
  fireEvent.click(screen.getByRole('button', { name: 'Decline call' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(calls('/companies/c1/calls/call-1/decline')[0][1]).toMatchObject({ method: 'POST' });
  expect(screen.getByRole('status').textContent).toBe('Declined voice call from Alice Example.');
  // A poll racing the decline still lists the call; it must not ring again.
  hint('call_started');
  await waitFor(() => expect(calls('/calls/incoming').length).toBeGreaterThan(1));
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('declines with Escape like the native back gesture', async () => {
  incoming = [invitation];
  renderOnTasks();
  const dialog = await ringing();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  await waitFor(() => expect(calls('/decline')).toHaveLength(1));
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
  const room = await screen.findByRole('dialog', { name: 'Audio call' }, ROOM_LOAD);
  expect(room.textContent).toContain('Alice Example');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(calls('/companies/c1/calls/call-1/token')[0][1]).toMatchObject({
    method: 'POST',
    body: { deviceId: 'device-1' },
  });
  // While this tab is in a call, a second invitation does not ring over it.
  incoming = [{ ...invitation, id: 'call-2' }];
  hint('call_started');
  await act(async () => {});
  expect(screen.queryByRole('alertdialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Leave call' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Audio call' })).toBeNull());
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
  expect(screen.queryByRole('dialog', { name: 'Audio call' })).toBeNull();
  expect(screen.getByRole('status').textContent).toBe(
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
    expect(screen.getByRole('status').textContent).toBe(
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
  await screen.findByRole('dialog', { name: 'Audio call' }, ROOM_LOAD);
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
