// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { ApiError } from '../data/api';
import { useCommunication } from './store';
import { clearAllDrafts, writeHistoryPosition } from './drafts';

const request = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ communicationRequest: request, streamURL: () => '' }));
afterEach(() => {
  cleanup();
  clearAllDrafts();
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
    const sockets: { onmessage?: (e: { data: string }) => void }[] = [];
    class FakeSocket {
      onopen?: () => void;
      onmessage?: (e: { data: string }) => void;
      onclose?: () => void;
      onerror?: () => void;
      constructor() {
        sockets.push(this);
      }
      close() {}
    }
    vi.stubGlobal('WebSocket', FakeSocket);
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

it.each(['metadata', 'command'])(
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
      throw new ApiError('Not found', 404, 'not_found');
    });
    const { result } = renderHook(() => useCommunication('c', 'u'));
    await waitFor(() => expect(result.current.conversations).toHaveLength(1));
    act(() => result.current.select('a'));
    if (lane === 'command') {
      await waitFor(() => expect(result.current.conversation?.id).toBe('a'));
      await act(async () => {
        await expect(result.current.command('/conversations/a/pin', {})).rejects.toMatchObject({
          status: 404,
        });
      });
    } else await waitFor(() => expect(result.current.error).toBe('Not found'));
    expect(result.current.conversations).toEqual([]);
    expect(result.current.conversation).toBeNull();
  },
);
