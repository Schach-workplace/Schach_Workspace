// @vitest-environment happy-dom
// T039: in the call, a muted person sees why and turns their own microphone
// back on; it comes on only once the call provider allows it.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  request: vi.fn(),
  permissions: { canPublish: true, canPublishSources: [1] } as { canPublish: boolean; canPublishSources: number[] },
  frame: undefined as undefined | ((frame: object) => void),
  participant: { setScreenShareEnabled: vi.fn(async () => {}), setMicrophoneEnabled: vi.fn(async () => {}), setCameraEnabled: vi.fn(async () => {}) },
}));
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => h.permissions,
  useLocalParticipant: () => ({ localParticipant: h.participant }),
}));
vi.mock('../data/api', () => ({ ApiError: class extends Error {}, request: (...args: unknown[]) => h.request(...args) }));
vi.mock('./realtime', () => ({
  acquireRealtime: () => ({
    connection: {
      onModeration: (listener: (frame: object) => void) => {
        h.frame = listener;
        return () => undefined;
      },
    },
    release: () => undefined,
  }),
}));
import { CallModerationBar } from './CallModerationBar';

const view = (me: object) => ({ meetingId: 'm', occurrenceId: 'o', me: { role: 'participant', ...me }, participants: [] });
const bar = <CallModerationBar company="co" meetingId="m" occurrenceId="o" userId="ana" />;
beforeEach(() => {
  h.request.mockReset();
  h.participant.setMicrophoneEnabled.mockClear();
  h.permissions = { canPublish: true, canPublishSources: [1] };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('unmutes by the person’s own click, once the provider allows it', async () => {
  h.request.mockImplementation((_path: string, init?: { body?: object }) =>
    Promise.resolve(init ? { changed: true, moderation: view({}) } : view({ audioMuted: true, canUnmute: true })),
  );
  const { rerender } = render(bar);
  expect(await screen.findByText(/The host muted you\./)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Unmute me' }));
  await waitFor(() => expect(screen.queryByText(/The host muted you/)).toBeNull());
  expect(h.request).toHaveBeenCalledWith('/companies/co/meetings/m/occurrences/o/moderation', { method: 'POST', body: { action: 'unmute_self' } });
  expect(h.participant.setMicrophoneEnabled).not.toHaveBeenCalled();
  h.permissions = { canPublish: true, canPublishSources: [1, 2] };
  rerender(<CallModerationBar company="co" meetingId="m" occurrenceId="o" userId="ana" />);
  await waitFor(() => expect(h.participant.setMicrophoneEnabled).toHaveBeenCalledExactlyOnceWith(true));
});

it('never turns the microphone on long after the click', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  h.request.mockImplementation((_path: string, init?: object) =>
    Promise.resolve(init ? { changed: true, moderation: view({}) } : view({ audioMuted: true, canUnmute: true })),
  );
  const { rerender } = render(bar);
  fireEvent.click(await screen.findByRole('button', { name: 'Unmute me' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Unmute me' })).toBeNull());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(31_000);
  });
  h.permissions = { canPublish: true, canPublishSources: [1, 2] };
  rerender(<CallModerationBar company="co" meetingId="m" occurrenceId="o" userId="ana" />);
  expect(h.participant.setMicrophoneEnabled).not.toHaveBeenCalled();
});

it('shows the audio lock without a button, and nothing to people who are free', async () => {
  h.request.mockResolvedValue(view({ audioMuted: true, canUnmute: false, shareStopped: true }));
  render(bar);
  expect(await screen.findByText(/not allowed participants to unmute/)).toBeTruthy();
  expect(screen.getByText(/stopped your screen share/)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  cleanup();
  h.request.mockResolvedValue(view({}));
  const { container } = render(bar);
  await waitFor(() => expect(h.request).toHaveBeenCalled());
  expect(container.textContent).toBe('');
});

it('asks a person whom a host wants to present, and shares only after their own click', async () => {
  h.request.mockResolvedValue(view({}));
  render(bar);
  const ask = () => act(async () => h.frame!({ meetingId: 'm', occurrenceId: 'o', action: 'share_requested' }));
  await act(async () => h.frame!({ meetingId: 'other', occurrenceId: 'o', action: 'share_requested' }));
  expect(screen.queryByRole('button', { name: 'Present' })).toBeNull();
  await ask();
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
  expect(screen.queryByText(/A host asks you to present/)).toBeNull();
  expect(h.participant.setScreenShareEnabled).not.toHaveBeenCalled();
  await ask();
  h.participant.setScreenShareEnabled.mockRejectedValueOnce(new Error('NotAllowedError'));
  fireEvent.click(screen.getByRole('button', { name: 'Present' }));
  expect(await screen.findByText(/Your screen is not shared/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Present' }));
  await waitFor(() => expect(screen.queryByText(/A host asks you to present/)).toBeNull());
  expect(h.participant.setScreenShareEnabled).toHaveBeenLastCalledWith(true);
});
