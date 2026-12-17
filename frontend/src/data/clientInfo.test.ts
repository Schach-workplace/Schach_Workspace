// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import * as implementation from '../../../shared/communication/clientInfo';
import { registerClientInfoCases } from '../../../shared/communication/clientInfo.cases';
import { probeRealtime, realtimeURL } from '../communication/realtime';
import { request } from './api';
import { webClient, webClientHeaders } from './clientInfo';

registerClientInfoCases(it, expect, implementation);

afterEach(() => vi.unstubAllGlobals());

it('identifies API requests, the v2 stream and its probe the same way', async () => {
  const calls: [string, RequestInit | undefined][] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    return new Response('{}', { status: 200 });
  });
  await request('/companies/c1/people');
  expect((calls[0][1]?.headers as Record<string, string>)[implementation.CLIENT_HEADER]).toBe(webClient);
  expect(new URL(realtimeURL('c1')).searchParams.get('client')).toBe(webClient);
  await probeRealtime('c1');
  expect(new URL(calls[1][0]).searchParams.get('client')).toBe(webClient);
});

it('sends nothing to another origin', () => {
  expect(webClientHeaders('https://api.example.invalid/api/x')).toEqual({});
  expect(webClientHeaders('/api/x')).toEqual({ [implementation.CLIENT_HEADER]: webClient });
});
