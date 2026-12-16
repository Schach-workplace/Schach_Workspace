// @vitest-environment happy-dom
// T024 fix round 1: a capabilities error turns device storage off only when
// the answer is definite (404); a blip keeps the restored policy and retries.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ capabilities: [] as unknown[], status: 0 }));
vi.mock('./api', () => ({
  communicationRequest: (_company: string, path: string) => {
    if (path === '/connect/v2/capabilities') {
      api.capabilities.push(path);
      return Promise.reject(Object.assign(new Error('capabilities failed'), { status: api.status }));
    }
    return new Promise(() => {});
  },
}));

import { useOfflineQueue } from './offlineQueue';
import { offlineStore } from '../../../shared/communication/offline';
import { clearMessageCapabilities } from '../../../shared/communication/messageCapabilities';

beforeEach(() => {
  offlineStore.reset('logout');
  clearMessageCapabilities();
  api.capabilities = [];
});
afterEach(() => {
  cleanup();
  offlineStore.reset('logout');
});

it.each([
  { status: 404, policy: 'memory' },
  { status: 503, policy: 'device' },
  { status: 429, policy: 'device' },
  { status: 0, policy: 'device' },
])('a capabilities answer of $status leaves the policy $policy', async ({ status, policy }) => {
  api.status = status;
  // The policy restored with the vault record.
  offlineStore.setPolicy('device');
  renderHook(() => useOfflineQueue('company', 'user', true));
  await waitFor(() => expect(api.capabilities).toHaveLength(1));
  await new Promise((r) => setTimeout(r, 0));
  expect(offlineStore.policy).toBe(policy);
});
