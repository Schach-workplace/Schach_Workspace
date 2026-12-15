// @vitest-environment happy-dom
// Connect 2.0 T017 in the web communication store: the device applied
// watermark (delivery, never read) and the gateway sync counters.
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useCommunication } from './store';
import { clearAllDrafts } from './drafts';
import { resetRealtime } from './realtime';

const request = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ communicationRequest: request, streamURL: () => '' }));
vi.mock('./webDevice', () => ({ registerWebDevice: async () => 'device-web' }));
afterEach(() => {
  cleanup();
  clearAllDrafts();
  resetRealtime();
  vi.unstubAllGlobals();
  request.mockReset();
});

const row = (sequence: number) => ({
  id: 'm' + sequence,
  conversationId: 'a',
  senderId: 'peer',
  body: 'Hello ' + sequence,
  revision: 1,
  sequence,
  removed: false,
  replyToId: '',
  mediaIds: [],
  createdAt: '2026-10-10T09:00:00Z',
  updatedAt: '2026-10-10T09:00:00Z',
});

it('T017.01: reports the applied watermark of a loaded room, never a read', async () => {
  vi.stubGlobal('WebSocket', undefined);
  const conversation = { id: 'a', title: 'Project chat', version: 1 };
  request.mockImplementation(async (_company: string, path: string) => {
    if (path === '/conversations') return { conversations: [conversation], cursor: '', hasMore: false };
    if (path === '/conversations/a') return { conversation, members: [] };
    if (path.startsWith('/conversations/a/messages'))
      return { messages: [row(1), row(2), row(3)], cursor: 'c', eventsCursor: 'e', hasMore: false };
    if (path === '/connect/v2/receipts') return { conversationId: 'a', applied: 3, read: 0 };
    return { events: [], cursor: 'e', hasMore: false };
  });
  const { result } = renderHook(() => useCommunication('c', 'u'));
  await waitFor(() => expect(result.current.conversations).toHaveLength(1));
  act(() => result.current.select('a'));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('c', '/connect/v2/receipts', {
      method: 'POST',
      body: { deviceId: 'device-web', conversationId: 'a', applied: 3 },
    }),
  );
  // Delivery is reported once and never as a read.
  await act(async () => {
    await result.current.refresh();
  });
  const posts = request.mock.calls.filter(([, path]) => path === '/connect/v2/receipts');
  expect(posts).toHaveLength(1);
  expect(request.mock.calls.some(([, path]) => String(path).endsWith('/read'))).toBe(false);
});

it('T017.04: gateway sync frames move the read and receipt counters', async () => {
  const sockets: { onmessage?: (e: { data: string }) => void; sent: unknown[] }[] = [];
  class FakeSocket {
    sent: unknown[] = [];
    onopen?: () => void;
    onmessage?: (e: { data: string }) => void;
    onclose?: (e: { code: number }) => void;
    onerror?: () => void;
    constructor() {
      sockets.push(this);
    }
    send(data: string) {
      this.sent.push(JSON.parse(data));
    }
    close() {}
  }
  vi.stubGlobal('WebSocket', FakeSocket);
  request.mockImplementation(async () => ({ conversations: [], cursor: '', hasMore: false }));
  const { result } = renderHook(() => useCommunication('c', 'u'));
  await waitFor(() => expect(sockets.length).toBe(1));
  const frame = (body: Record<string, unknown>) =>
    act(() => sockets[0].onmessage!({ data: JSON.stringify({ v: 2, ...body }) }));
  frame({ type: 'hello', protocol: 2, heartbeatMs: 25000 });
  expect(result.current.readSync).toBe(0);
  frame({ type: 'sync', readRevision: 1, receiptRevision: 0 });
  await waitFor(() => expect(result.current.readSync).toBe(1));
  frame({ type: 'sync', readRevision: 2, receiptRevision: 0 });
  await waitFor(() => expect(result.current.readSync).toBe(2));
  const receipts = result.current.receiptSync;
  frame({ type: 'sync', readRevision: 2, receiptRevision: 1 });
  await waitFor(() => expect(result.current.receiptSync).toBe(receipts + 1));
  expect(result.current.readSync).toBe(2);
});
