// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { ApiError } from '../data/api';
import { useCommunication } from './store';
import { clearAllDrafts, readDraft, writeDraft, writeHistoryPosition } from './drafts';
import { resetRealtime } from './realtime';
import { joinCall } from './joinCall';

const request = vi.hoisted(() => vi.fn());
// T017: the delivery reporter registers a device; keep tests off the network.
vi.mock('./webDevice', () => ({ registerWebDevice: async () => 'device-test' }));
vi.mock('./api', () => ({ communicationRequest: request, streamURL: () => '' }));
afterEach(() => {
  cleanup();
  clearAllDrafts();
  resetRealtime();
  vi.unstubAllGlobals();
});

it('loads the latest page on open and fetches the earlier page only when asked', async () => {
  vi.stubGlobal('WebSocket', undefined);
  writeHistoryPosition({
    serverOrigin: window.location.origin,
    companyId: 'c',
    userId: 'u',
    conversationId: 'a',
  }, { anchorId: 'old', oldestSequence: 1, atBottom: false });
  const conversation = { id: 'a', title: 'Project chat', version: 1 };
  let earlierReads = 0;
  request.mockImplementation(async (_company, path) => {
    if (path === '/conversations')
      return { conversations: [conversation], cursor: '', hasMore: false };
    if (path === '/conversations/a') return { conversation, members: [] };
    if (path.endsWith('/messages'))
      return { messages: [{ id: 'latest', sequence: 2 }], cursor: 'older', hasMore: true };
    if (path.endsWith('/messages?cursor=older')) {
      earlierReads++;
      return { messages: [{ id: 'old', sequence: 1 }], cursor: '', hasMore: false };
    }
    return { events: [], cursor: '', hasMore: false };
  });
  const { result } = renderHook(() => useCommunication('c', 'u'));
  await waitFor(() => expect(result.current.conversations).toHaveLength(1));
  act(() => result.current.select('a'));
  await waitFor(() => expect(result.current.conversation?.id).toBe('a'));
  expect(result.current.messages.map((message) => message.id)).toEqual(['latest']);
  expect(earlierReads).toBe(0);
  await act(async () => result.current.loadMore());
  expect(result.current.messages.map((message) => message.id)).toEqual(['old', 'latest']);
  expect(earlierReads).toBe(1);
});

it.each(['call_missed', 'call_ended', 'call_started'])(
  'refreshes call state when the room stream reports %s (C06, T007.04)',
  async (eventKind) => {
    // This server does not offer the v2 company socket: the v1 room stream is used.
    const sockets: { onmessage?: (e: { data: string }) => void }[] = [];
    class FakeSocket {
      onopen?: () => void;
      onmessage?: (e: { data: string }) => void;
      onclose?: (e: { code: number }) => void;
      onerror?: () => void;
      constructor(url: string) {
        if (url.includes('/connect/v2/')) queueMicrotask(() => this.onclose?.({ code: 1006 }));
        else sockets.push(this);
      }
      send() {}
      close() {}
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    // The probe confirms it: the stream URL answers 404 over plain HTTP.
    const probes: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      probes.push(url);
      return { status: url.includes('/connect/v2/') ? 404 : 200 };
    });
    const conversation = { id: 'a', title: 'Project chat', version: 1 };
    request.mockImplementation(async (_company, path) => {
      if (path === '/conversations')
        return { conversations: [conversation], cursor: '', hasMore: false };
      if (path === '/conversations/a') return { conversation, members: [] };
      if (path.endsWith('/messages')) return { messages: [], cursor: '', hasMore: false };
      return { events: [], cursor: '', hasMore: false };
    });
    const { result } = renderHook(() => useCommunication('c', 'u'));
    await waitFor(() => expect(result.current.conversations).toHaveLength(1));
    act(() => result.current.select('a'));
    await waitFor(() => expect(sockets.length).toBeGreaterThan(0));
    expect(probes.some((url) => url.includes('/api/companies/c/connect/v2/stream'))).toBe(true);
    const before = result.current.callRevision;
    const hint = (eventSequence: number, kind: string) =>
      act(() =>
        sockets.at(-1)!.onmessage!({
          data: JSON.stringify({ kind: 'changed', conversationId: 'a', eventSequence, eventKind: kind }),
        }),
      );
    hint(1, eventKind);
    await waitFor(() => expect(result.current.callRevision).toBe(before + 1));
    hint(2, 'message_created');
    hint(2, eventKind); // a replayed sequence is not a new transition
    expect(result.current.callRevision).toBe(before + 1);
  },
);

it.each(['metadata', 'command', 'breakout denial'])(
  'removes a cached private title on %s authorization denial',
  async (lane) => {
    vi.stubGlobal('WebSocket', undefined);
    const conversation = { id: 'a', title: 'Private destination', version: 1 };
    request.mockImplementation(async (_company, path) => {
      if (path === '/conversations')
        return { conversations: [conversation], cursor: '', hasMore: false };
      if (path === '/conversations/a' && lane === 'metadata')
        throw new ApiError('Not found', 404, 'not_found');
      if (path === '/conversations/a') return { conversation, members: [] };
      if (path.endsWith('/messages')) return { messages: [], cursor: '', hasMore: false };
      if (path.endsWith('/sync')) return { events: [], cursor: '', hasMore: false };
      if (lane === 'breakout denial') throw new ApiError('Forbidden', 403, 'forbidden');
      throw new ApiError('Not found', 404, 'not_found');
    });
    const { result } = renderHook(() => useCommunication('c', 'u'));
    await waitFor(() => expect(result.current.conversations).toHaveLength(1));
    act(() => result.current.select('a'));
    if (lane !== 'metadata') {
      await waitFor(() => expect(result.current.conversation?.id).toBe('a'));
      await act(async () => {
        const attempt = lane === 'command'
          ? result.current.command('/conversations/a/pin', {})
          : joinCall(result.current.command, 'u', 'call');
        await expect(attempt).rejects.toMatchObject({ status: lane === 'command' ? 404 : 403 });
      });
    } else await waitFor(() => expect(result.current.error).toBe('Not found'));
    expect(result.current.conversations).toEqual([]);
    expect(result.current.conversation).toBeNull();
  },
);

it('keeps the conversation open when a direct call has no breakout rooms', async () => {
  vi.stubGlobal('WebSocket', undefined);
  const conversation = { id: 'a', title: 'Direct conversation', version: 1 };
  const call = { id: 'call', kind: 'video', state: 'active', version: 1 };
  request.mockImplementation(async (_company, path) => {
    if (path === '/conversations') return { conversations: [conversation], cursor: '', hasMore: false };
    if (path === '/conversations/a') return { conversation, members: [] };
    if (path.endsWith('/messages')) return { messages: [], cursor: '', hasMore: false };
    if (path === '/calls/call/breakouts') throw new ApiError('Not found', 404, 'not_found');
    if (path === '/calls/call/token') return { token: 'grant', url: 'wss://rtc.test', call };
    return { events: [], cursor: '', hasMore: false };
  });

  const { result } = renderHook(() => useCommunication('c', 'u'));
  await waitFor(() => expect(result.current.conversations).toEqual([conversation]));
  act(() => result.current.select('a'));
  await waitFor(() => expect(result.current.conversation).toEqual(conversation));
  const privacyEpoch = result.current.privacyEpoch;

  await act(async () => {
    await expect(joinCall(result.current.command, 'u', call.id)).resolves.toMatchObject({ call, place: null });
  });

  expect(result.current.conversation).toEqual(conversation);
  expect(result.current.conversations).toEqual([conversation]);
  expect(result.current.privacyEpoch).toBe(privacyEpoch);
});

it('follows the open room on the v2 company socket and refreshes call state from its hints (T015)', async () => {
  const sockets: {
    url: string;
    sent: unknown[];
    onmessage?: (e: { data: string }) => void;
    onclose?: (e: { code: number }) => void;
  }[] = [];
  class FakeSocket {
    url: string;
    sent: unknown[] = [];
    onopen?: () => void;
    onmessage?: (e: { data: string }) => void;
    onclose?: (e: { code: number }) => void;
    onerror?: () => void;
    constructor(url: string) {
      this.url = url;
      sockets.push(this);
    }
    send(data: string) {
      this.sent.push(JSON.parse(data));
    }
    close() {}
  }
  vi.stubGlobal('WebSocket', FakeSocket);
  const conversation = { id: 'a', title: 'Project chat', version: 1 };
  let syncs = 0;
  request.mockImplementation(async (_company, path) => {
    if (path === '/conversations') return { conversations: [conversation], cursor: '', hasMore: false };
    if (path === '/conversations/a') {
      syncs++;
      return { conversation, members: [] };
    }
    if (path.endsWith('/messages')) return { messages: [], cursor: '', hasMore: false };
    return { events: [], cursor: '', hasMore: false };
  });
  const { result } = renderHook(() => useCommunication('c', 'u'));
  await waitFor(() => expect(result.current.conversations).toHaveLength(1));
  act(() => result.current.select('a'));
  await waitFor(() => expect(sockets.length).toBe(1));
  const socket = sockets[0];
  // T056: the socket names the client (version and capability) in its query.
  expect(socket.url).toMatch(/\/api\/companies\/c\/connect\/v2\/stream\?client=web%2F[^&]+cap%3D\d+$/);
  const frame = (body: Record<string, unknown>) =>
    act(() => socket.onmessage!({ data: JSON.stringify({ v: 2, ...body }) }));
  frame({ type: 'hello', protocol: 2, heartbeatMs: 25000 });
  await waitFor(() => expect(result.current.connected).toBe(true));
  expect(socket.sent).toContainEqual({ type: 'subscribe', inbox: true, rooms: [{ id: 'a' }] });
  await waitFor(() => expect(result.current.conversation?.id).toBe('a'));
  const before = result.current.callRevision;
  const syncsBefore = syncs;
  frame({ type: 'hint', conversationId: 'a', eventId: 'e1', eventSequence: 1, eventKind: 'call_started' });
  await waitFor(() => expect(result.current.callRevision).toBe(before + 1));
  await waitFor(() => expect(syncs).toBeGreaterThan(syncsBefore));
  // Another room's hint (inbox) does not refresh this room.
  frame({ type: 'hint', conversationId: 'b', eventId: 'e9', eventSequence: 9, eventKind: 'call_started' });
  expect(result.current.callRevision).toBe(before + 1);
  // No v1 room stream was opened.
  expect(sockets.length).toBe(1);
});

// T016.03: reopening a room resumes from its applied checkpoint (memory only).
it('resumes a reopened room from its applied checkpoint and never across a company switch', async () => {
  vi.stubGlobal('WebSocket', undefined);
  const conversation = { id: 'a', title: 'Project chat', version: 1 };
  const requests: string[] = [];
  request.mockImplementation(async (company, path) => {
    requests.push(company + path);
    if (path === '/conversations') return { conversations: [conversation], cursor: '', hasMore: false };
    if (path === '/conversations/a') return { conversation, members: [{ userId: 'u', epoch: 1, role: 'member' }] };
    if (path === '/conversations/a/messages')
      return { messages: [{ id: 'm1', sequence: 1, revision: 1, body: 'one' }], cursor: 'o', eventsCursor: 'e1', hasMore: false };
    if (path === '/conversations/a/sync?cursor=e1&include=messages')
      return {
        events: [{ kind: 'message_edited', messageId: 'm1' }],
        messages: [{ id: 'm1', sequence: 1, revision: 2, body: 'edited' }],
        cursor: 'e2',
        hasMore: false,
      };
    if (path === '/conversations/a/sync?cursor=e2&include=messages') return { events: [], messages: [], cursor: 'e2', hasMore: false };
    throw new Error('Unexpected ' + path);
  });
  const { result, rerender } = renderHook(({ company }) => useCommunication(company, 'u'), {
    initialProps: { company: 'c' },
  });
  act(() => result.current.select('a'));
  await waitFor(() => expect(result.current.messages.map((m) => m.body)).toEqual(['edited']));
  act(() => result.current.select(''));
  requests.length = 0;
  act(() => result.current.select('a'));
  await waitFor(() => expect(result.current.messages.map((m) => m.body)).toEqual(['edited']));
  expect(requests.filter((p) => p.includes('/messages'))).toEqual([]);
  expect(requests).toContain('c/conversations/a/sync?cursor=e2&include=messages');
  // Another company never sees the checkpoint (the app clears drafts on switch).
  clearAllDrafts();
  requests.length = 0;
  rerender({ company: 'd' });
  act(() => result.current.select('a'));
  await waitFor(() => expect(requests).toContain('d/conversations/a/messages'));
  expect(requests.some((p) => p.startsWith('d/') && p.includes('cursor=e2'))).toBe(false);
});

// T016.04: an out-of-scope replay position clears and re-snapshots at once.
it('answers a rejected replay position with an immediate authorized snapshot', async () => {
  vi.stubGlobal('WebSocket', undefined);
  const conversation = { id: 'a', title: 'Project chat', version: 1 };
  let rejoined = false;
  let snapshots = 0;
  request.mockImplementation(async (_company, path) => {
    if (path === '/conversations') return { conversations: [conversation], cursor: '', hasMore: false };
    if (path === '/conversations/a') return { conversation, members: [{ userId: 'u', epoch: 1, role: 'member' }] };
    if (path === '/conversations/a/messages') {
      snapshots++;
      return rejoined
        ? { messages: [{ id: 'm9', sequence: 9, revision: 1, body: 'after rejoin' }], cursor: 'o', eventsCursor: 'fresh', hasMore: false }
        : { messages: [{ id: 'm1', sequence: 1, revision: 1, body: 'before' }], cursor: 'o', eventsCursor: 'old', hasMore: false };
    }
    if (path.includes('cursor=old') && rejoined)
      throw new ApiError('Replay position is no longer valid.', 409, 'refetch_required', 'membership_changed');
    return { events: [], messages: [], cursor: path.includes('fresh') ? 'fresh' : 'old', hasMore: false };
  });
  const { result } = renderHook(() => useCommunication('c', 'u'));
  act(() => result.current.select('a'));
  await waitFor(() => expect(result.current.messages.map((m) => m.id)).toEqual(['m1']));
  writeDraft(roomScope, { body: 'unsent' });
  rejoined = true;
  await act(async () => result.current.refresh());
  await waitFor(() => expect(result.current.messages.map((m) => m.id)).toEqual(['m9']));
  expect(snapshots).toBe(2);
  expect(result.current.error).toBe('');
  // An authorization boundary (rejoin) clears the room's drafts.
  expect(readDraft(roomScope).body).toBe('');
});

const roomScope = {
  serverOrigin: import.meta.env.VITE_API_URL || window.location.origin,
  companyId: 'c',
  userId: 'u',
  conversationId: 'a',
};

// Review fix 1(b): a position-only rejection that reaches the store (for
// example a replica signing with another key, which answers cursor_invalid
// even to the engine's own snapshot cursor) re-snapshots but keeps drafts.
it('re-snapshots after a position-only rejection without clearing drafts', async () => {
  vi.stubGlobal('WebSocket', undefined);
  const conversation = { id: 'a', title: 'Project chat', version: 1 };
  let rejections = 0;
  let snapshots = 0;
  request.mockImplementation(async (_company, path) => {
    if (path === '/conversations') return { conversations: [conversation], cursor: '', hasMore: false };
    if (path === '/conversations/a') return { conversation, members: [{ userId: 'u', epoch: 1, role: 'member' }] };
    if (path === '/conversations/a/messages') {
      snapshots++;
      return snapshots === 1
        ? { messages: [{ id: 'm1', sequence: 1, revision: 1, body: 'before' }], cursor: 'o', eventsCursor: 'e', hasMore: false }
        : { messages: [{ id: 'm2', sequence: 2, revision: 1, body: 'after' }], cursor: 'o', eventsCursor: 'e', hasMore: false };
    }
    if (rejections > 0) {
      rejections--;
      throw new ApiError('Replay position is no longer valid.', 409, 'refetch_required', 'cursor_invalid');
    }
    return { events: [], messages: [], cursor: 'e', hasMore: false };
  });
  const { result } = renderHook(() => useCommunication('c', 'u'));
  act(() => result.current.select('a'));
  await waitFor(() => expect(result.current.messages.map((m) => m.id)).toEqual(['m1']));
  writeDraft(roomScope, { body: 'keep me' });
  rejections = 2;
  await act(async () => result.current.refresh());
  await waitFor(() => expect(result.current.messages.map((m) => m.id)).toEqual(['m2']));
  expect(rejections).toBe(0);
  expect(snapshots).toBeGreaterThanOrEqual(3);
  expect(result.current.error).toBe('');
  expect(readDraft(roomScope).body).toBe('keep me');
});
