// @vitest-environment happy-dom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const live = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  return {
    remote: [] as { name?: string; isMicrophoneEnabled?: boolean; isScreenShareEnabled?: boolean }[],
    local: { isMicrophoneEnabled: false, isScreenShareEnabled: false },
    listeners,
    room: {
      localParticipant: {
        permissions: { canPublish: true, canPublishSources: [1, 2, 3, 4] },
        setCameraEnabled: vi.fn().mockResolvedValue(undefined),
        setMicrophoneEnabled: vi.fn().mockResolvedValue(undefined),
        setScreenShareEnabled: vi.fn().mockResolvedValue(undefined),
      },
      on(event: string, fn: (...args: unknown[]) => void) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
      },
      off(event: string, fn: (...args: unknown[]) => void) {
        listeners.get(event)?.delete(fn);
      },
    },
  };
});
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  useMaybeRoomContext: () => live.room,
  useRemoteParticipants: () => live.remote,
  useLocalParticipant: () => live.local,
}));
const send = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ communicationRequest: send }));

import { ApiError } from '../data/api';
import { CallRequestButtons, CallRequestNotices, type CallAnswer } from './CallRequests';

function Harness({ start, peerName }: { start: CallAnswer; peerName?: string }) {
  const [answer, setAnswer] = useState(start);
  const [error, setError] = useState('');
  const props = {
    company: 'co', callId: 'call', userId: 'me', peerName, answer, onError: setError,
    onAnswer: (change: Partial<CallAnswer>) => setAnswer((last) => ({ ...last, ...change })),
  };
  return <><CallRequestNotices {...props} /><CallRequestButtons {...props} />{error && <p data-testid="error">{error}</p>}</>;
}

const emit = (event: string, source: string) => act(async () => {
  for (const fn of [...(live.listeners.get(event) ?? [])]) fn({ source });
});
const participants = [{ userId: 'me', state: 'media_active' }, { userId: 'asha', state: 'media_active' }];

beforeEach(() => {
  live.remote = [{ name: 'Asha', isMicrophoneEnabled: true }];
  live.local = { isMicrophoneEnabled: false, isScreenShareEnabled: false };
  send.mockReset().mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  live.listeners.clear();
  vi.clearAllMocks();
});

it('shows no button for what the server does not offer', () => {
  live.remote = [{ name: 'Asha', isMicrophoneEnabled: false }];
  render(<Harness start={{ participants }} peerName="Asha" />);
  expect(screen.queryAllByRole('button')).toHaveLength(0);
});

it('turns a voice call into a video call and opens only this camera', async () => {
  send.mockResolvedValue({ call: { kind: 'video' }, publish: { sources: ['microphone', 'camera'] } });
  render(<Harness start={{ can: { video: true } }} peerName="Asha" />);
  fireEvent.click(screen.getByRole('button', { name: 'Turn on video' }));
  await waitFor(() => expect(live.room.localParticipant.setCameraEnabled).toHaveBeenCalledWith(true));
  expect(send).toHaveBeenCalledExactlyOnceWith('co', '/calls/call/kind', { method: 'POST', body: { kind: 'video' } });
});

it('says why video could not be turned on and keeps the camera off', async () => {
  send.mockRejectedValue(new ApiError('This call stays a voice call.', 409, 'call_kind_fixed'));
  render(<Harness start={{ can: { video: true } }} peerName="Asha" />);
  fireEvent.click(screen.getByRole('button', { name: 'Turn on video' }));
  expect((await screen.findByTestId('error')).textContent).toBe('This call stays a voice call.');
  expect(live.room.localParticipant.setCameraEnabled).not.toHaveBeenCalled();
});

it('asks the other person to unmute once', async () => {
  live.remote = [{ name: 'Asha', isMicrophoneEnabled: false }];
  render(<Harness start={{ can: { askUnmute: true }, participants }} peerName="Asha" />);
  const button = screen.getByRole('button', { name: 'Ask Asha to unmute' });
  await act(async () => {
    fireEvent.click(button);
  });
  await act(async () => {
    fireEvent.click(button);
  });
  expect(send).toHaveBeenCalledExactlyOnceWith('co', '/calls/call/ask-unmute', { method: 'POST', body: { userId: 'asha' } });
});

it('never opens the microphone without the person', async () => {
  render(<Harness start={{ can: {}, unmuteRequest: { userId: 'asha', at: '2026-01-01T00:00:00Z' } }} peerName="Asha" />);
  expect(screen.getByRole('alert').textContent).toContain('Asha asks you to turn on your microphone.');
  expect(live.room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
  });
  expect(live.room.localParticipant.setMicrophoneEnabled).toHaveBeenCalledWith(true);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('tells the server when sharing starts and stops', async () => {
  render(<Harness start={{ can: { present: true }, presenterId: '' }} peerName="Asha" />);
  await emit('localTrackPublished', 'camera');
  expect(send).not.toHaveBeenCalled();
  await emit('localTrackPublished', 'screen_share');
  expect(send).toHaveBeenLastCalledWith('co', '/calls/call/present', { method: 'POST', body: { action: 'start' } });
  await emit('localTrackUnpublished', 'screen_share');
  expect(send).toHaveBeenLastCalledWith('co', '/calls/call/present', { method: 'POST', body: { action: 'stop' } });
});

it('stops the own screen when someone else was faster', async () => {
  send.mockRejectedValue(new ApiError('Someone else is presenting now.', 409, 'already_presenting'));
  render(<Harness start={{ can: { present: true }, presenterId: '' }} peerName="Asha" />);
  await emit('localTrackPublished', 'screen_share');
  await waitFor(() => expect(live.room.localParticipant.setScreenShareEnabled).toHaveBeenCalledWith(false));
  expect(screen.getByTestId('error').textContent).toBe('Someone else is presenting now.');
});

it('names the presenter and takes over from exactly that person', async () => {
  send.mockResolvedValue({ presenterId: 'me' });
  live.remote = [{ name: 'Ravi' }, { name: 'Asha', isScreenShareEnabled: true }];
  render(<Harness start={{ can: { present: true }, presenterId: 'asha' }} />);
  expect(screen.getByText(/Asha is presenting\./)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Present instead' }));
  expect(await screen.findByText('You can share your screen now.')).toBeTruthy();
  expect(send).toHaveBeenCalledExactlyOnceWith('co', '/calls/call/present', { method: 'POST', body: { action: 'start', replaces: 'asha' } });
});
