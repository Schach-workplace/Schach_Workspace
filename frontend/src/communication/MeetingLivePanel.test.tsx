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

it('loads ended chat through advancing pages and allows retry at a stalled cursor', async () => {
  const ended = { state: 'ended', live: false, admitted: false, chatMore: true, pollAfterMs: 0 };
  const t = transport(view(ended));
  render(<MeetingLivePanel transport={t} target={target} />);
  await screen.findByText('Agenda first');
  const more = await screen.findByRole('button', { name: 'Load more messages' });
  fireEvent.click(more);
  await screen.findByText(/Chat history could not advance/);
  const page = { id: 'c3', seq: 3, authorKind: 'member', authorName: 'Alice', body: 'Last page', createdAt: 'x' };
  t.set(view({ ...ended, chat: [page], chatCursor: 3, chatMore: false, removed: [1] }));
  fireEvent.click(screen.getByRole('button', { name: 'Load more messages' }));
  expect(await screen.findByText('Last page')).toBeTruthy();
  expect(screen.queryByText('Agenda first')).toBeNull();
  expect(screen.getAllByText('Last page')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Load more messages' })).toBeNull();
});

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

it('keeps the chat draft when a guest switches to activity and back', async () => {
  const t = transport(view());
  const guest = { kind: 'guest' as const };
  const { rerender } = render(<MeetingLivePanel transport={t} target={guest} section="chat" />);
  fireEvent.change(await screen.findByLabelText('Message'), { target: { value: 'Draft message' } });
  expect(screen.queryByRole('button', { name: 'Raise hand' })).toBeNull();
  rerender(<MeetingLivePanel transport={t} target={guest} section="activity" />);
  expect(screen.getByRole('button', { name: 'Raise hand' })).toBeTruthy();
  expect(screen.queryByLabelText('Message')).toBeNull();
  rerender(<MeetingLivePanel transport={t} target={guest} section="chat" />);
  expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Draft message');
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

it('preserves edits during a delayed chat response and retries a lost response with its original ID', async () => {
  const t = transport(view());
  const send = t.post;
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  t.post = vi.fn().mockImplementationOnce(() => new Promise((yes, no) => { resolve = yes; reject = no; })).mockImplementation(send);
  render(<MeetingLivePanel transport={t} target={target} />);
  const message = await screen.findByLabelText('Message') as HTMLTextAreaElement;
  fireEvent.change(message, { target: { value: 'First message' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await act(async () => reject(new Error('Lost response')));
  expect(message.value).toBe('First message');
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await screen.findByText('First message');
  expect(vi.mocked(t.post).mock.calls[0][1]).toEqual(vi.mocked(t.post).mock.calls[1][1]);
  await waitFor(() => expect(message.value).toBe(''));
  vi.mocked(t.post).mockImplementationOnce(() => new Promise((yes) => { resolve = yes; }));
  fireEvent.change(message, { target: { value: 'Second message' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  fireEvent.change(message, { target: { value: 'Next draft' } });
  await act(async () => resolve({ message: { id: 'c4', seq: 4, authorKind: 'member', authorName: 'Me', mine: true, body: 'Second message', createdAt: 'x' } }));
  expect(await screen.findByText('Second message')).toBeTruthy();
  expect(message.value).toBe('Next draft');
});

it('reuses a poll key after a lost response and keeps a newer poll draft intact', async () => {
  const t = transport(view({ canHost: true }));
  let resolve!: (value: unknown) => void;
  const post = t.post;
  t.post = vi.fn().mockRejectedValueOnce(new Error('Lost response')).mockImplementationOnce(() => new Promise((yes) => { resolve = yes; })).mockImplementation(post);
  render(<MeetingLivePanel transport={t} target={target} />);
  const question = await screen.findByLabelText('Question') as HTMLInputElement;
  const options = screen.getByLabelText('Options (one per line)') as HTMLTextAreaElement;
  const start = () => fireEvent.click(screen.getByRole('button', { name: 'Start poll' }));
  fireEvent.change(question, { target: { value: 'Original?' } });
  fireEvent.change(options, { target: { value: 'A\nB' } });
  start();
  await screen.findByText('Lost response');
  start();
  fireEvent.change(question, { target: { value: 'Next question?' } });
  fireEvent.change(options, { target: { value: 'C\nD' } });
  await act(async () => resolve({ poll: { id: 'p2', question: 'Original?', options: ['A', 'B'], state: 'open', counts: [0, 0], votes: 0, audience: 3, myChoice: -1, version: 1, createdAt: 'x' } }));
  expect(vi.mocked(t.post).mock.calls[0][1]).toEqual(vi.mocked(t.post).mock.calls[1][1]);
  expect(question.value).toBe('Next question?');
  expect(options.value).toBe('C\nD');
  start();
  await waitFor(() => expect(vi.mocked(t.post)).toHaveBeenCalledTimes(3));
  expect((vi.mocked(t.post).mock.calls[2][1] as { retryKey: string }).retryKey).not.toBe((vi.mocked(t.post).mock.calls[1][1] as { retryKey: string }).retryKey);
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

// Fix round 1: the polling rule and host moderation.
it('lets a host remove a chat line and drops lines the server lists as removed', async () => {
  const t = transport(view({ canHost: true }));
  render(<MeetingLivePanel transport={t} target={target} />);
  const button = await screen.findByRole('button', { name: 'Remove message from Alice' });
  // Removal asks first: Cancel posts nothing and brings the button back.
  fireEvent.click(button);
  expect(screen.getByText(/Remove this message for everyone\?/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(t.posts.some((p) => p.path.endsWith('/remove'))).toBe(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Remove message from Alice' }));
  // The re-read after the removal lists the line as removed.
  t.set(view({ canHost: true, chat: [], removed: [1] }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm remove' }));
  await waitFor(() => expect(t.posts.some((p) => p.path === '/companies/c1/meetings/m1/occurrences/o1/chat/c1/remove')).toBe(true));
  await waitFor(() => expect(screen.queryByText('Agenda first')).toBeNull());
  expect(screen.getByText('Hello')).toBeTruthy();
});

it('polls by the server pace, slowly with an open socket, and stops after 404 or the meeting', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  try {
    // Live without a socket: every pollAfterMs.
    const t = transport(view({ pollAfterMs: 2000 }));
    const { unmount } = render(<MeetingLivePanel transport={t} target={target} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(t.get).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(t.get).toHaveBeenCalledTimes(2);
    unmount();

    // Live with an open socket: frames drive reads; polling every 15 s.
    const s = transport(view({ pollAfterMs: 2000 }));
    const realtime: MeetingLiveRealtime = { status: 'open', onStatus: () => () => undefined, onMeetingLive: () => () => undefined };
    const second = render(<MeetingLivePanel transport={s} target={target} realtime={realtime} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(s.get).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15500);
    });
    expect(s.get).toHaveBeenCalledTimes(2);
    second.unmount();

    // After the meeting (pollAfterMs 0): one read only.
    const e = transport(view({ state: 'ended', live: false, admitted: false, pollAfterMs: 0 }));
    const third = render(<MeetingLivePanel transport={e} target={target} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(e.get).toHaveBeenCalledTimes(1);
    third.unmount();

    // Access ended (404): one read, then no more.
    const gone = transport(view());
    gone.get = vi.fn(async () => {
      throw Object.assign(new Error('Not found'), { status: 404, code: 'not_found' });
    });
    render(<MeetingLivePanel transport={gone} target={target} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(gone.get).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
