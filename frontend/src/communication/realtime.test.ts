// @vitest-environment happy-dom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { probeRealtime } from './realtime';
import * as implementation from '../../../shared/communication/realtime';
import { registerRealtimeCases } from '../../../shared/communication/realtime.cases';
registerRealtimeCases(it, expect, implementation);

describe('probeRealtime (T015 fix)', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('treats only 404 as unsupported and never puts a token in the URL', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    let status = 404;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return { status };
    });
    expect(await probeRealtime('c 1')).toBe('unsupported');
    for (status of [426, 401, 503]) expect(await probeRealtime('c')).toBe('retry');
    expect(calls[0][0]).toMatch(/^https?:\/\/[^?]+\/api\/companies\/c%201\/connect\/v2\/stream\?client=web%2F[\d.]+\+cap%3D\d+$/);
    expect(calls[0][1]).toEqual({ credentials: 'include' });
  });
});
