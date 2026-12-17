// @vitest-environment happy-dom
// T039: the members' moderation panel: role badges, host and co-host
// controls as the server allows them, a participant's own consent to unmute,
// confirmation before removal, never an unmute for someone else.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const request = vi.fn();
vi.mock('../data/api', () => ({
  ApiError: class extends Error {
    constructor(
      message: string,
      public status: number,
      public code: string,
    ) {
      super(message);
    }
  },
  request: (...args: unknown[]) => request(...args),
}));

import { MeetingModerationPanel } from './MeetingModerationPanel';
import { ApiError } from '../data/api';

const people = [
  { kind: 'member', id: 'host', name: 'Hana', role: 'host', inCall: true },
  { kind: 'member', id: 'ana', name: 'Ana', role: 'participant', audioMuted: true },
  { kind: 'guest', id: 'g1', name: 'Sam', role: 'participant', guest: true },
];
const view = (me: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  meetingId: 'm1',
  occurrenceId: 'o1',
  callId: 'c1',
  hostId: 'host',
  hostAvailable: true,
  locked: false,
  audioLocked: false,
  ended: false,
  version: 1,
  me,
  participants: people,
  ...extra,
});
const PATH = '/companies/co/meetings/m1/occurrences/o1/moderation';

afterEach(() => {
  cleanup();
  request.mockReset();
});

it('gives the host the controls and never an unmute for someone else', async () => {
  request.mockImplementation((path: string, init?: { method?: string; body?: Record<string, unknown> }) => {
    expect(path).toBe(PATH);
    if (init?.method === 'POST') return Promise.resolve({ changed: true, moderation: view({ role: 'host', canModerate: true, canManageRoles: true, canEndForAll: true }, { locked: true }) });
    return Promise.resolve(view({ role: 'host', canModerate: true, canManageRoles: true, canEndForAll: true }));
  });
  const confirm = vi.fn(() => false);
  render(<MeetingModerationPanel company="co" meetingId="m1" occurrenceId="o1" userId="host" confirm={confirm} />);
  const ana = await screen.findByRole('listitem', { name: /Ana, Muted/ });
  expect(ana.textContent).toContain('Ask to unmute');
  expect(ana.textContent).not.toMatch(/Unmute Ana|^Unmute$/);
  expect(screen.getByRole('listitem', { name: /Sam, guest/ }).textContent).not.toContain('Make co-host');
  expect(screen.getByRole('listitem', { name: /Hana, Host/ }).querySelector('button')).toBeNull();
  // Removal asks first; declining sends nothing.
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove from meeting' })[0]);
  expect(confirm).toHaveBeenCalled();
  expect(request.mock.calls.filter((c) => c[1]?.method === 'POST')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Lock meeting' }));
  await waitFor(() => expect(request.mock.calls.some((c) => c[1]?.method === 'POST' && c[1].body.action === 'lock' && c[1].body.locked === true)).toBe(true));
  await screen.findByRole('button', { name: 'Unlock meeting' });
  fireEvent.click(screen.getByRole('button', { name: 'Ask to unmute' }));
  await waitFor(() =>
    expect(request.mock.calls.some((c) => c[1]?.body?.action === 'request_unmute' && c[1].body.targetKind === 'member' && c[1].body.targetId === 'ana')).toBe(true),
  );
});

it('lets a muted participant consent, and explains the audio lock', async () => {
  let me: Record<string, unknown> = { role: 'participant', audioMuted: true, unmuteRequested: true, canUnmute: true };
  request.mockImplementation((_path: string, init?: { method?: string; body?: Record<string, unknown> }) => {
    if (init?.method === 'POST') {
      expect(init.body).toEqual({ action: 'unmute_self' });
      me = { role: 'participant' };
    }
    return Promise.resolve(view(me));
  });
  render(<MeetingModerationPanel company="co" meetingId="m1" occurrenceId="o1" userId="ana" />);
  expect(await screen.findByText(/A host asks you to unmute/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Mute everyone' })).toBeNull();
  expect(screen.getByRole('listitem', { name: /Ana/ }).querySelector('button')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Unmute me' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Unmute me' })).toBeNull());
  cleanup();
  request.mockReset();
  request.mockResolvedValue(view({ role: 'participant', audioMuted: true, canUnmute: false }, { audioLocked: true }));
  render(<MeetingModerationPanel company="co" meetingId="m1" occurrenceId="o1" userId="ana" />);
  expect(await screen.findByText(/has not allowed participants to unmute/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Unmute me' })).toBeNull();
});

it('shows a co-host no role or end controls, and the server refusal', async () => {
  request.mockImplementation((_path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return Promise.reject(new ApiError('nope', 403, 'target_is_host'));
    return Promise.resolve(view({ role: 'cohost', canModerate: true }));
  });
  render(<MeetingModerationPanel company="co" meetingId="m1" occurrenceId="o1" userId="co" confirm={() => true} />);
  await screen.findByRole('button', { name: 'Mute everyone' });
  expect(screen.queryByRole('button', { name: 'End meeting for all' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Make co-host' })).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: 'Stop video' })[0]);
  expect(await screen.findByText('Nobody can do this to the host.')).toBeTruthy();
});

it('offers the take-over when the host is gone, and says a removed person is out', async () => {
  request.mockResolvedValue(view({ role: 'cohost', canModerate: true, canClaimHost: true }, { hostAvailable: false }));
  render(<MeetingModerationPanel company="co" meetingId="m1" occurrenceId="o1" userId="co" />);
  expect(await screen.findByRole('button', { name: 'Take over as host' })).toBeTruthy();
  expect(screen.getByText(/no longer here/)).toBeTruthy();
  cleanup();
  request.mockReset();
  request.mockResolvedValue(view({ role: 'participant', removed: true }));
  render(<MeetingModerationPanel company="co" meetingId="m1" occurrenceId="o1" userId="ana" />);
  expect(await screen.findByText(/A host removed you from this meeting/)).toBeTruthy();
});
