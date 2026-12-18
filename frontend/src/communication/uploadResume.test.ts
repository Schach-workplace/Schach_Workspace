// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { listenForUploadResume } from './uploads';
import { mediaUploads, uploadProbeIntervalMs, uploadRetryDelays, UploadCancelledError } from '../../../shared/communication/resumableUpload';
import { bytesSource, fakeMediaServer, sha256 } from '../../../shared/communication/resumableUpload.cases';

// T047 fix round 1: an upload that ran out of retries waits for the network
// and is revived by the browser's online/visibility events or the probe.
const scope = { serverOrigin: 'https://one.test', companyId: 'c', userId: 'u', conversationId: 'room-a' };
const originalSleep = mediaUploads.sleep;
let stop: (() => void) | null = null;

afterEach(() => {
  stop?.();
  stop = null;
  mediaUploads.reset();
  mediaUploads.sleep = originalSleep;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function noBackoff() {
  mediaUploads.sleep = (ms, signal, wake) =>
    ms !== null
      ? Promise.resolve()
      : new Promise<void>((resolve, reject) => {
          wake(resolve);
          signal.addEventListener('abort', () => reject(new UploadCancelledError()), { once: true });
        });
}

async function until(check: () => boolean) {
  for (let i = 0; i < 500 && !check(); i++) await new Promise((r) => setTimeout(r, 1));
  expect(check()).toBe(true);
}

it('an upload waiting for the network resumes when the browser is back online', async () => {
  noBackoff();
  stop = listenForUploadResume();
  const server = fakeMediaServer();
  server.fault(/parts\/2$/, () => Object.assign(new TypeError('Failed to fetch'), { status: 0 }), 1 + uploadRetryDelays.length);
  const running = mediaUploads.start(scope, bytesSource('a.txt', 40), { key: 'web-online', transport: server.transport, sha256 });
  await until(() => mediaUploads.get('web-online')?.phase === 'waiting' && server.calls.filter((c) => c.endsWith('/parts/2')).length === 1 + uploadRetryDelays.length);
  window.dispatchEvent(new Event('online'));
  await expect(running).resolves.toBe('med-1');
  expect(server.calls.filter((c) => c === 'POST /conversations/room-a/media')).toHaveLength(1);
});

it('a visible tab resumes waiting uploads and the probe wakes them only while some wait', () => {
  vi.useFakeTimers();
  const resume = vi.spyOn(mediaUploads, 'resumeAll').mockImplementation(() => undefined);
  stop = listenForUploadResume();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(resume).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(uploadProbeIntervalMs);
  expect(resume).toHaveBeenCalledTimes(1);
  vi.spyOn(mediaUploads, 'snapshot').mockReturnValue([
    { key: 'k', scope, fileName: 'a.txt', size: 1, phase: 'waiting', sentBytes: 0 },
  ]);
  vi.advanceTimersByTime(uploadProbeIntervalMs);
  expect(resume).toHaveBeenCalledTimes(2);
  stop();
  stop = null;
  vi.advanceTimersByTime(uploadProbeIntervalMs * 3);
  window.dispatchEvent(new Event('online'));
  expect(resume).toHaveBeenCalledTimes(2);
});
