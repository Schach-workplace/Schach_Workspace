// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { PRESENCE_IDLE_AFTER_MS } from '../../../shared/communication/presence';
import { acquireRealtime, resetRealtime } from './realtime';

// T025: the shared web socket reports this tab's activity.
const sockets: { sent: Record<string, unknown>[]; onmessage?: (e: { data: string }) => void }[] = [];
class FakeSocket {
  sent: Record<string, unknown>[] = [];
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;
  onopen?: () => void;
  onerror?: () => void;
  constructor() {
    sockets.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {}
}

afterEach(() => {
  resetRealtime();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sockets.length = 0;
});

it.each([{ enabled: false }, { enabled: true, realtimeV2: false }])(
  'shares discovery and skips the upgrade for %j',
  async (release) => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const fetch = vi.fn(async () => Response.json({ release }));
    vi.stubGlobal('fetch', fetch);
    const host = acquireRealtime('company-a', 'user-a')!;
    const room = acquireRealtime('company-a', 'user-a')!;
    expect(room.connection).toBe(host.connection);
    await vi.waitFor(() => expect(host.connection.status).toBe('unavailable'));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sockets).toHaveLength(0);
    host.release();
    room.release();
  },
);

it.each([401, 403])('does not upgrade after a denied capability read (%i)', async (status) => {
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('fetch', async () => Response.json({ error: { code: 'denied' } }, { status }));
  const lease = acquireRealtime('company-a', 'user-a')!;
  await vi.waitFor(() => expect(lease.connection.status).toBe('unavailable'));
  expect(sockets).toHaveLength(0);
  lease.release();
});

it('does not open a late socket after logout during discovery', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('fetch', async () => Response.json({ release: { enabled: true } }));
  acquireRealtime('company-a', 'user-a');
  resetRealtime();
  await vi.advanceTimersByTimeAsync(0);
  expect(sockets).toHaveLength(0);
});

it('reports active on open, idle after five quiet minutes, active again on input', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', async () => Response.json({ release: { enabled: true } }));
  vi.stubGlobal('WebSocket', FakeSocket);
  const lease = acquireRealtime('company-a', 'user-a');
  expect(lease).not.toBeNull();
  await vi.advanceTimersByTimeAsync(0);
  const socket = sockets[0];
  socket.onmessage!({ data: JSON.stringify({ v: 2, type: 'hello' }) });
  const presence = () => socket.sent.filter((f) => f.type === 'presence').map((f) => f.activity);
  expect(presence()).toEqual(['active']);
  vi.advanceTimersByTime(PRESENCE_IDLE_AFTER_MS);
  expect(presence()).toEqual(['active', 'idle']);
  window.dispatchEvent(new Event('keydown'));
  expect(presence()).toEqual(['active', 'idle', 'active']);
  // After the socket is closed, input no longer reports anything.
  resetRealtime();
  window.dispatchEvent(new Event('keydown'));
  vi.advanceTimersByTime(PRESENCE_IDLE_AFTER_MS);
  expect(presence()).toEqual(['active', 'idle', 'active']);
});
