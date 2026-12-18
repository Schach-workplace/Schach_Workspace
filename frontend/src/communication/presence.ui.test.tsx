// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RealtimeConnection, type RealtimeSocket } from '../../../shared/communication/realtime';

// T025: the conversation's live line on the web, over a fake v2 socket.
class FakeSocket implements RealtimeSocket {
  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code?: number }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  sent: Record<string, unknown>[] = [];
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {}
  server(frame: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify({ v: 2, ...frame }) });
  }
  drop(code = 1006) {
    this.onclose?.({ code });
  }
}

const live = vi.hoisted(() => ({ socket: null as FakeSocket | null, connection: null as RealtimeConnection | null, available: true }));
vi.mock('./realtime', () => ({
  acquireRealtime: () => (live.available && live.connection ? { connection: live.connection, release: () => {} } : null),
}));

import { ConversationActivity } from './presence';
import { clearAllDrafts, writeDraft } from './drafts';

const scope = { serverOrigin: 'https://one.test', companyId: 'c1', userId: 'me', conversationId: 'room' };

function open() {
  live.connection = new RealtimeConnection({
    open: () => {
      live.socket = new FakeSocket();
      return live.socket;
    },
  });
  live.socket!.server({ type: 'hello' });
}

afterEach(() => {
  cleanup();
  live.connection?.close();
  live.connection = null;
  live.available = true;
  clearAllDrafts();
});

it('shows who is typing and the DM peer presence, animates the chat indicator, and sends typing from the draft', async () => {
  open();
  const typingTarget = document.createElement('div');
  render(
    <ConversationActivity company="c1" userId="me" room="room" draftScope={scope} names={{ alex: 'Alex' }} peerId="alex" typingTarget={typingTarget} />,
  );
  await act(async () => {
    live.socket!.server({ type: 'presence', snapshot: true, users: [{ userId: 'alex', status: 'online' }] });
    live.socket!.server({ type: 'typing', conversationId: 'room', userId: 'alex', state: 'start', ttlMs: 6000 });
  });
  expect(screen.getByText('Online')).toBeTruthy();
  expect(typingTarget.querySelectorAll('.connect-typing-bubble > span')).toHaveLength(3);
  expect(typingTarget.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
  expect(screen.getByText('Alex is typing…')).toBeTruthy();
  await act(async () => {
    live.socket!.server({ type: 'typing', conversationId: 'room', userId: 'alex', state: 'stop' });
  });
  expect(screen.queryByText('Alex is typing…')).toBeNull();
  expect(typingTarget.childElementCount).toBe(0);
  // Typing in the composer is read from the draft; clearing it (sent) stops.
  await act(async () => {
    writeDraft(scope, { body: 'Hello' });
  });
  await act(async () => {
    writeDraft(scope, { body: '' });
  });
  const typing = live.socket!.sent.filter((f) => f.type === 'typing');
  expect(typing).toEqual([
    { type: 'typing', conversationId: 'room', state: 'start' },
    { type: 'typing', conversationId: 'room', state: 'stop' },
  ]);
  // The roster is sent once, after the 300 ms debounce.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 350));
  });
  expect(live.socket!.sent).toContainEqual({ type: 'presence_subscribe', users: ['alex'] });
});

it('clears the chat indicator when typing expires or the socket drops, and ignores other conversations', async () => {
  vi.useFakeTimers();
  try {
    open();
    const typingTarget = document.createElement('div');
    render(<ConversationActivity company="c1" userId="me" room="room" draftScope={scope} names={{ alex: 'Alex' }} typingTarget={typingTarget} />);
    act(() => live.socket!.server({ type: 'typing', conversationId: 'another-room', userId: 'alex', state: 'start', ttlMs: 6000 }));
    expect(typingTarget.childElementCount).toBe(0);
    act(() => live.socket!.server({ type: 'typing', conversationId: 'room', userId: 'alex', state: 'start', ttlMs: 1000 }));
    expect(typingTarget.querySelector('[data-testid="conversation-typing-indicator"]')).toBeTruthy();
    act(() => vi.advanceTimersByTime(1000));
    expect(typingTarget.childElementCount).toBe(0);
    act(() => live.socket!.server({ type: 'typing', conversationId: 'room', userId: 'alex', state: 'start', ttlMs: 6000 }));
    expect(typingTarget.childElementCount).toBe(1);
    act(() => live.socket!.drop());
    expect(typingTarget.childElementCount).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('renders nothing without the v2 socket (v1 fallback)', () => {
  live.available = false;
  const { container } = render(
    <ConversationActivity company="c1" userId="me" room="room" draftScope={scope} names={{}} peerId="alex" />,
  );
  expect(container.innerHTML).toBe('');
});

it('hides the peer presence while the socket is not open, so a dropped connection never shows a stale status', async () => {
  open();
  render(<ConversationActivity company="c1" userId="me" room="room" draftScope={scope} names={{}} peerId="alex" />);
  await act(async () => {
    live.socket!.server({ type: 'presence', snapshot: true, users: [{ userId: 'alex', status: 'online' }] });
  });
  expect(screen.getByText('Online')).toBeTruthy();
  const first = live.socket!;
  await act(async () => {
    first.drop(1006);
  });
  expect(screen.queryByText('Online')).toBeNull();
  // The client reconnects (0.5–1 s); nothing shows until the new snapshot.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1100));
  });
  expect(live.socket).not.toBe(first);
  await act(async () => {
    live.socket!.server({ type: 'hello' });
  });
  expect(screen.queryByText('Online')).toBeNull();
  expect(live.socket!.sent).toContainEqual({ type: 'presence_subscribe', users: ['alex'] });
  await act(async () => {
    live.socket!.server({ type: 'presence', snapshot: true, users: [{ userId: 'alex', status: 'away' }] });
  });
  expect(screen.getByText('Away')).toBeTruthy();
});
