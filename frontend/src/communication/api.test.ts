// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { streamURL } from './api';

afterEach(() => vi.unstubAllEnvs());

it('opens the same-origin chat stream when the configured API base is relative', () => {
  vi.stubEnv('VITE_API_URL', '/');
  const origin = window.location.origin.replace(/^http/, 'ws');
  expect(streamURL('qa company', 'conversation')).toBe(
    `${origin}/api/companies/qa%20company/conversations/conversation/stream`,
  );
});

it('uses secure websocket transport for an HTTPS API base', () => {
  vi.stubEnv('VITE_API_URL', 'https://api.example.invalid/');
  expect(streamURL('company', 'conversation')).toBe(
    'wss://api.example.invalid/api/companies/company/conversations/conversation/stream',
  );
});
