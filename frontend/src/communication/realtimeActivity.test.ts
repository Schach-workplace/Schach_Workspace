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

it('reports active on open, idle after five quiet minutes, active again on input', () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  const lease = acquireRealtime('company-a', 'user-a');
  expect(lease).not.toBeNull();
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
