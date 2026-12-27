// @vitest-environment happy-dom
import { useState } from 'react';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => vi.fn());
vi.mock('../data/api', () => ({ request: api, ApiError: class extends Error {} }));
vi.mock('./realtime', () => ({ acquireRealtime: () => null }));
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  useLocalParticipant: () => ({ localParticipant: { identity: 'self', name: 'Asha' } }),
  useRemoteParticipants: () => [
    { identity: 'guest', name: 'Jordan Guest' },
    { identity: 'member', name: 'Nisha' },
  ],
}));

import { MeetingRoomPanel, useMeetingInvitation, type MeetingRoomTab } from './MeetingRoomPanel';

const base = '/companies/co/meetings/m1/occurrences/o1';
const detail = {
  id: 'm1',
  conversationId: 'conv',
  title: 'Design review',
  kind: 'instant',
  state: 'scheduled',
  canManage: true,
};
const live = {
  occurrenceId: 'o1',
  state: 'live',
  live: true,
  admitted: true,
  canHost: false,
  me: { kind: 'member', key: 'm:self' },
  chat: [],
  chatCursor: 0,
  chatMore: false,
  hands: [],
  polls: [],
  reactions: [],
  reactionCursor: 0,
  reactionEmoji: [],
  retentionDays: 365,
  pollAfterMs: 60_000,
};

beforeEach(() => {
  api.mockReset();
  api.mockImplementation(
    async (path: string, options?: { method?: string; body?: { body?: string } }) => {
      if (path === '/companies/co/meetings/m1') return detail;
      if (path.startsWith(`${base}/live`)) return live;
      if (path === `${base}/chat` && options?.method === 'POST')
        return {
          message: {
            id: 'msg',
            seq: 1,
            authorKind: 'member',
            authorId: 'self',
            authorName: 'Asha',
            mine: true,
            guest: false,
            body: options.body?.body,
            createdAt: '2026-12-19T12:00:00Z',
          },
        };
      if (path === `${base}/hands/raise`) return {};
      throw new Error(`Unexpected request: ${path}`);
    },
  );
});
afterEach(cleanup);

function Harness({
  canInvite = false,
  breakoutTools,
}: {
  canInvite?: boolean;
  breakoutTools?: React.ReactNode;
}) {
  const [tab, setTab] = useState<MeetingRoomTab | null>('chat');
  return (
    <>
      <button onClick={() => setTab('chat')}>Open chat</button>
      <MeetingRoomPanel
        id="tools"
        name="Design review"
        company="co"
        meetingId="m1"
        occurrenceId="o1"
        userId="self"
        tab={tab}
        onTab={setTab}
        onClose={() => setTab(null)}
        canInvite={canInvite}
        onInvite={() => undefined}
        breakoutTools={breakoutTools}
      />
    </>
  );
}

it('preserves drafts across tabs and closing tools, sends through the occurrence API, and supports hand raising', async () => {
  render(<Harness />);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Message' }), {
    target: { value: 'Review the drawing' },
  });
  fireEvent.click(screen.getByRole('tab', { name: 'Notes' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Your meeting notes' }), {
    target: { value: 'My private note' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Close meeting tools' }));
  expect(screen.queryByRole('tabpanel')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  expect((screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe(
    'Review the drawing',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('Review the drawing')).toBeTruthy();
  expect(api).toHaveBeenCalledWith(
    `${base}/chat`,
    expect.objectContaining({
      method: 'POST',
      body: expect.objectContaining({ body: 'Review the drawing' }),
    }),
  );
  fireEvent.click(screen.getByRole('tab', { name: 'Activity' }));
  fireEvent.click(screen.getByRole('button', { name: 'Raise hand' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      `${base}/hands/raise`,
      expect.objectContaining({ method: 'POST' }),
    ),
  );
  fireEvent.click(screen.getByRole('tab', { name: 'Notes' }));
  expect(
    (screen.getByRole('textbox', { name: 'Your meeting notes' }) as HTMLTextAreaElement).value,
  ).toBe('My private note');
});

it('uses live room membership and filters people, with invitation and breakout tools permission gated', () => {
  const { rerender } = render(<Harness />);
  fireEvent.click(screen.getByRole('tab', { name: 'People' }));
  expect(screen.getByText('Jordan Guest')).toBeTruthy();
  expect(screen.getByText('Nisha')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Invite people' })).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Rooms' })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search people in this room' }), {
    target: { value: 'Jordan' },
  });
  expect(screen.queryByText('Nisha')).toBeNull();
  rerender(<Harness canInvite breakoutTools={<p>Real breakout manager</p>} />);
  expect(screen.getByRole('button', { name: 'Invite people' })).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'Rooms' }));
  expect(screen.getByText('Real breakout manager')).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Rooms' }), { key: 'Home' });
  expect(screen.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected')).toBe('true');
});

it('only offers invitations when the real meeting detail permits management', async () => {
  const { result, rerender } = renderHook(
    ({ meetingId }) => useMeetingInvitation('co', meetingId),
    { initialProps: { meetingId: 'm1' } },
  );
  await waitFor(() => expect(result.current?.id).toBe('m1'));
  api.mockResolvedValueOnce({ ...detail, id: 'm2', canManage: false });
  rerender({ meetingId: 'm2' });
  expect(result.current).toBeNull();
  await waitFor(() => expect(api).toHaveBeenCalledWith('/companies/co/meetings/m2'));
  expect(result.current).toBeNull();
});
