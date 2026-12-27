// @vitest-environment happy-dom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../data/api';
import { clearAllDrafts, readHistoryPosition, writeHistoryPosition } from './drafts';

const api = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ communicationRequest: api, streamURL: () => '' }));
vi.mock('./webDevice', () => ({ registerWebDevice: async () => 'device-test' }));
vi.mock('./realtime', () => ({ acquireRealtime: () => null }));
vi.mock('@livekit/components-react', () => ({
  useLocalParticipantPermissions: () => undefined,
  useTrackToggle: () => ({ enabled: false, pending: false, toggle: async () => undefined }),
  useLocalParticipant: () => ({
    localParticipant: { identity: 'opaque-self', name: 'Asha', isMicrophoneEnabled: true },
    isMicrophoneEnabled: true,
  }),
  useRemoteParticipants: () => [
    { identity: 'opaque-peer', name: 'Nisha', isMicrophoneEnabled: false },
  ],
}));

import { ConnectCallPanel, type ConnectCallTab } from './ConnectCallPanel';

const nav = {
  serverOrigin: import.meta.env.VITE_API_URL || window.location.origin,
  companyId: 'co',
  userId: 'self',
  conversationId: '$navigation',
};
const conversation = { id: 'conv', companyId: 'co', title: 'Review', version: 1, archived: false };
const members = [
  { userId: 'self', displayName: 'Asha', epoch: 1, active: true, role: 'member' },
  { userId: 'remote', displayName: 'Nisha', epoch: 1, active: true, role: 'member' },
  { userId: 'invitee', displayName: 'Jordan', epoch: 1, active: true, role: 'member' },
  { userId: 'other', displayName: 'Not invited', epoch: 1, active: true, role: 'member' },
];
const firstMessage = {
  id: 'm1',
  conversationId: 'conv',
  senderId: 'remote',
  body: '<img src=x onerror=evil()>',
  sequence: 1,
  revision: 1,
  removed: false,
  createdAt: '2026-12-19T08:00:00Z',
};
let failNextSend = false;
let denyPost = false;
let membershipEpoch = 1;

beforeEach(() => {
  vi.stubGlobal('WebSocket', undefined);
  failNextSend = false;
  denyPost = false;
  membershipEpoch = 1;
  api.mockReset();
  api.mockImplementation(
    async (
      company: string,
      path: string,
      options?: { method?: string; body?: { body: string; clientMessageId: string } },
    ) => {
      if (company !== 'co') throw new Error('Unexpected company');
      if (path === '/conversations/conv')
        return {
          conversation,
          members: members.map((member) =>
            member.userId === 'self' ? { ...member, epoch: membershipEpoch } : member,
          ),
          permissions: { post: !denyPost },
        };
      if (path === '/conversations/conv/messages' && options?.method === 'POST') {
        if (failNextSend) {
          failNextSend = false;
          throw new Error('Connection lost');
        }
        return {
          message: { ...firstMessage, id: 'm2', senderId: 'self', sequence: 2, ...options.body },
        };
      }
      if (path === '/conversations/conv/messages')
        return { messages: [firstMessage], cursor: '', hasMore: false, eventsCursor: 'e' };
      if (path.startsWith('/conversations/conv/sync'))
        return { events: [], messages: [], cursor: 'e', hasMore: false };
      if (path === '/connect/v2/receipts' || path === '/conversations/conv/read') return {};
      if (path === '/calls/call')
        return {
          call: { id: 'call', conversationId: 'conv' },
          participants: [
            { userId: 'invitee', state: 'ringing' },
            { userId: 'remote', state: 'media_active' },
          ],
        };
      throw new Error(`Unexpected request: ${path}`);
    },
  );
});
afterEach(() => {
  cleanup();
  clearAllDrafts();
  vi.unstubAllGlobals();
});

function Harness({ initial = 'chat' }: { initial?: ConnectCallTab }) {
  const [tab, setTab] = useState<ConnectCallTab | null>(initial);
  return (
    <>
      <button onClick={() => setTab('chat')}>Open chat</button>
      <ConnectCallPanel
        id="panel"
        company="co"
        conversationId="conv"
        userId="self"
        callId="call"
        name="Review"
        tab={tab}
        onTab={setTab}
        onClose={() => setTab(null)}
      />
    </>
  );
}

it('uses the authorized conversation timeline, keeps the workspace selection, and sends escaped text', async () => {
  writeHistoryPosition(nav, { anchorId: 'elsewhere' });
  const { container } = render(<Harness />);
  expect(await screen.findByText(firstMessage.body)).toBeTruthy();
  expect(container.querySelector('img')).toBeNull();
  expect(api).not.toHaveBeenCalledWith('co', '/conversations', expect.anything());
  expect(readHistoryPosition(nav)?.anchorId).toBe('elsewhere');
  const input = screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: '<script>draft</script>' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Notes' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Your call notes' }), {
    target: { value: 'Private note' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Close conversation panel' }));
  expect(screen.queryByRole('tabpanel')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
  expect(input.value).toBe('<script>draft</script>');
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
  expect(await screen.findByText('<script>draft</script>')).toBeTruthy();
  expect(container.querySelector('script')).toBeNull();
  expect(api).toHaveBeenCalledWith(
    'co',
    '/conversations/conv/messages',
    expect.objectContaining({
      method: 'POST',
      body: expect.objectContaining({
        body: '<script>draft</script>',
        clientMessageId: expect.any(String),
      }),
    }),
  );
  fireEvent.click(screen.getByRole('tab', { name: 'Notes' }));
  expect(
    (screen.getByRole('textbox', { name: 'Your call notes' }) as HTMLTextAreaElement).value,
  ).toBe('Private note');
  expect(screen.getByRole('button', { name: 'Download notes' })).toHaveProperty('disabled', false);
});

it('retries a send with the same client ID when delivery is uncertain', async () => {
  failNextSend = true;
  render(<Harness />);
  await screen.findByText(firstMessage.body);
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
    target: { value: 'Retry me' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
  expect(await screen.findByText(/Connection lost/)).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('button', { name: 'Retry send' }));
  await screen.findByText('Retry me');
  const payloads = api.mock.calls
    .filter(
      ([, path, options]) => path === '/conversations/conv/messages' && options?.method === 'POST',
    )
    .map(([, , options]) => options.body);
  expect(payloads).toHaveLength(2);
  expect(payloads[0]).toEqual(payloads[1]);
});

it('discards an uncertain send when a fresh authorization read reveals a membership change', async () => {
  failNextSend = true;
  render(<Harness />);
  await screen.findByText(firstMessage.body);
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
    target: { value: 'Private old draft' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
  await screen.findByText(/Connection lost/);
  membershipEpoch++;
  fireEvent.click(screen.getByRole('button', { name: 'Retry send' }));
  await waitFor(() =>
    expect((screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe(
      '',
    ),
  );
  const sends = api.mock.calls.filter(
    ([, path, options]) => path === '/conversations/conv/messages' && options?.method === 'POST',
  );
  expect(sends).toHaveLength(1);
});

it('shows live membership and checked invitations separately, with keyboard tabs and people search', async () => {
  render(<Harness initial="people" />);
  const joined = screen.getByRole('list', { name: 'Joined participants' });
  expect(within(joined).getByText('Asha (You)')).toBeTruthy();
  expect(within(joined).getByText('Nisha')).toBeTruthy();
  await screen.findByText('Jordan');
  expect(
    within(screen.getByRole('list', { name: 'Invited participants' })).getByText('Jordan'),
  ).toBeTruthy();
  expect(screen.queryByText('Not invited')).toBeNull();
  expect(screen.queryByRole('button', { name: /Invite people/ })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search people in this call' }), {
    target: { value: 'Nisha' },
  });
  expect(within(joined).queryByText('Asha (You)')).toBeNull();
  expect(within(joined).getByText('Nisha')).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('tab', { name: 'People' }), { key: 'ArrowRight' });
  expect(screen.getByRole('tab', { name: 'Notes' })).toHaveProperty('tabIndex', 0);
  expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(
    screen.getByRole('tab', { name: 'Notes' }).id,
  );
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Your call notes' }), { key: 'Escape' });
  expect(screen.queryByRole('tabpanel')).toBeNull();
});

it('honors the server posting policy and hides private messages when access is denied', async () => {
  denyPost = true;
  render(<Harness />);
  await screen.findByText('You have read-only access to this conversation.');
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: 'Send message' })).toHaveProperty('disabled', true);
  cleanup();
  api.mockImplementation(async () => {
    throw new ApiError('Forbidden', 403, 'forbidden');
  });
  render(<Harness />);
  await screen.findByText('Forbidden');
  expect(screen.queryByText(firstMessage.body)).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveProperty('disabled', true);
});
