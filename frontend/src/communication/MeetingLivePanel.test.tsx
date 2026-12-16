// @vitest-environment happy-dom
// T040: the meeting live panel: occurrence chat (guests labelled), the hand
// queue with host lowering, throttled reactions, fixed-audience polls, and a
// read-only view after the meeting.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MeetingLivePanel, type MeetingLiveRealtime } from './MeetingLivePanel';
import type { MeetingLiveFrame, MeetingLiveTransport } from '../../../shared/communication/meetingLive';

const target = { kind: 'member' as const, company: 'c1', meeting: 'm1', occurrence: 'o1' };

function view(extra: Record<string, unknown> = {}) {
  return {
    occurrenceId: 'o1',
    state: 'live',
    live: true,
    admitted: true,
    canHost: false,
    me: { kind: 'member', key: 'm:u1' },
    chat: [
      { id: 'c1', seq: 1, authorKind: 'member', authorId: 'u2', authorName: 'Alice', guest: false, mine: false, body: 'Agenda first', createdAt: '2026-12-16T10:00:00Z' },
      { id: 'c2', seq: 2, authorKind: 'guest', authorName: 'Sam', guest: true, mine: false, body: 'Hello', createdAt: '2026-12-16T10:00:01Z' },
    ],
    chatCursor: 2,
    chatMore: false,
    hands: [
      { position: 1, participantKey: 'm:u2', kind: 'member', userId: 'u2', name: 'Alice', guest: false, mine: false, raisedAt: '2026-12-16T10:00:02Z' },
      { position: 2, participantKey: 'g:g1', kind: 'guest', name: 'Sam', guest: true, mine: false, raisedAt: '2026-12-16T10:00:03Z' },
    ],
    polls: [{ id: 'p1', question: 'Lunch?', options: ['Pizza', 'Salad'], state: 'open', counts: [1, 3], votes: 4, audience: 6, myChoice: -1, version: 1, createdAt: 'x' }],
    reactions: [],
    reactionCursor: 0,
    reactionEmoji: ['👍'],
    retentionDays: 365,
    pollAfterMs: 60000,
    ...extra,
  };
}

function transport(initial: Record<string, unknown>) {
  const posts: { path: string; body: unknown }[] = [];
  let current = initial;
  const t: MeetingLiveTransport & { posts: typeof posts; set(v: Record<string, unknown>): void } = {
    posts,
    set(v) {
      current = v;
    },
    get: vi.fn(async () => current),
    post: vi.fn(async (path: string, body: unknown) => {
      posts.push({ path, body });
      if (path.endsWith('/chat'))
        return { message: { id: 'c3', seq: 3, authorKind: 'member', authorId: 'u1', authorName: 'Me', guest: false, mine: true, body: (body as { body: string }).body, createdAt: 'x' } };
      if (path.endsWith('/polls')) return { poll: { id: 'p2', question: 'Q', options: ['a', 'b'], state: 'open', counts: [0, 0], votes: 0, audience: 3, myChoice: -1, version: 1, createdAt: 'x' } };
      return {};
    }),
  };
  return t;
}

afterEach(() => cleanup());

it('shows the occurrence chat with guests labelled and sends a message once', async () => {
  const t = transport(view());
  render(<MeetingLivePanel transport={t} target={target} />);
  expect(await screen.findByText('Agenda first')).toBeTruthy();
  expect(screen.getByText('Sam (guest)')).toBeTruthy();
  expect(screen.getByText('1. Alice')).toBeTruthy();
  expect(screen.getByText('2. Sam (guest)')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'My point' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByText('My point');
  const sent = t.posts.find((p) => p.path.endsWith('/chat'))!;
  expect(sent.path).toBe('/companies/c1/meetings/m1/occurrences/o1/chat');
  expect((sent.body as { clientMessageId: string }).clientMessageId).toMatch(/^mc-/);
  // A non-host sees no host controls.
  expect(screen.queryByRole('button', { name: 'Lower all hands' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Start poll' })).toBeNull();
});

it('raises the own hand and lets the host lower one or all', async () => {
  const t = transport(view({ canHost: true }));
  render(<MeetingLivePanel transport={t} target={target} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Raise hand' }));
  await waitFor(() => expect(t.posts.some((p) => p.path.endsWith('/hands/raise'))).toBe(true));
  fireEvent.click(screen.getByRole('button', { name: "Lower Sam (guest)'s hand" }));
  await waitFor(() => expect(t.posts.some((p) => (p.body as { participantKey?: string }).participantKey === 'g:g1')).toBe(true));
  fireEvent.click(screen.getByRole('button', { name: 'Lower all hands' }));
  await waitFor(() => expect(t.posts.some((p) => (p.body as { all?: boolean }).all === true)).toBe(true));
  expect(screen.getByText(/kept 365 days/)).toBeTruthy();
});

it('throttles reactions on the client under the server limit', async () => {
  const t = transport(view());
  render(<MeetingLivePanel transport={t} target={target} />);
  const button = await screen.findByRole('button', { name: 'React: Applause' });
  for (let i = 0; i < 12; i++) fireEvent.click(button);
  await waitFor(() => expect(t.posts.filter((p) => p.path.endsWith('/reactions'))).toHaveLength(10));
  expect(await screen.findByText('Too many reactions. Wait a few seconds.')).toBeTruthy();
});

it('shows realtime reactions for this occurrence only', async () => {
  const t = transport(view());
  let listener: ((f: MeetingLiveFrame) => void) | undefined;
  const realtime: MeetingLiveRealtime = { onMeetingLive: (l) => ((listener = l), () => undefined) };
  render(<MeetingLivePanel transport={t} target={target} realtime={realtime} viewerUserId="u1" />);
  await screen.findByText('Agenda first');
  act(() => listener!({ conversationId: 'r1', occurrenceId: 'other', event: 'reaction', reaction: { emoji: '🎉', kind: 'member', name: 'Bob', seq: 1 } }));
  act(() => listener!({ conversationId: 'r1', occurrenceId: 'o1', event: 'reaction', reaction: { emoji: '👏', kind: 'guest', name: 'Sam', seq: 2 } }));
  const stream = screen.getByLabelText('Recent reactions');
  expect(stream.textContent).toContain('👏 Sam (guest)');
  expect(stream.textContent).not.toContain('🎉');
});

it('votes and lets the host start a poll', async () => {
  const t = transport(view({ canHost: true }));
  render(<MeetingLivePanel transport={t} target={target} />);
  fireEvent.click(await screen.findByLabelText(/Salad/));
  await waitFor(() => expect(t.posts.some((p) => p.path.endsWith('/polls/p1/vote') && (p.body as { choice: number }).choice === 1)).toBe(true));
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Q' } });
  fireEvent.change(screen.getByLabelText('Options (one per line)'), { target: { value: 'a\na' } });
  fireEvent.click(screen.getByRole('button', { name: 'Start poll' }));
  expect(await screen.findByText('Options must be different.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Options (one per line)'), { target: { value: 'a\nb' } });
  fireEvent.click(screen.getByRole('button', { name: 'Start poll' }));
  await waitFor(() => expect(t.posts.some((p) => p.path.endsWith('/polls'))).toBe(true));
});

it('is read-only after the meeting', async () => {
  const t = transport(view({ state: 'ended', live: false, admitted: false, hands: [] }));
  render(<MeetingLivePanel transport={t} target={target} />);
  expect(await screen.findByText('Agenda first')).toBeTruthy();
  expect(screen.getByText(/Ended · chat kept 365 days/)).toBeTruthy();
  expect(screen.queryByLabelText('Message')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Raise hand' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'React: Applause' })).toBeNull();
});
