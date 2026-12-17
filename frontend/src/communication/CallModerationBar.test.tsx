// @vitest-environment happy-dom
// T039: in the call, a muted person sees why and turns their own microphone
// back on; it comes on only once the call provider allows it.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  request: vi.fn(),
  permissions: { canPublish: true, canPublishSources: [1] } as { canPublish: boolean; canPublishSources: number[] },
  participant: { setMicrophoneEnabled: vi.fn(async () => {}), setCameraEnabled: vi.fn(async () => {}) },
}));
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => h.permissions,
  useLocalParticipant: () => ({ localParticipant: h.participant }),
}));
vi.mock('../data/api', () => ({ ApiError: class extends Error {}, request: (...args: unknown[]) => h.request(...args) }));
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
