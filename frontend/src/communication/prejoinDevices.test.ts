// T038 fix round 1: the web prejoin seam never leaks a capture stream that
// resolves after release() or after a newer check started.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { webPrejoinDevices } from './prejoinDevices';

type Track = { kind: string; stop: ReturnType<typeof vi.fn> };

function fakeStream(kinds: string[]) {
  const tracks: Track[] = kinds.map((kind) => ({ kind, stop: vi.fn() }));
  const stream = {
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
  } as unknown as MediaStream;
  return { stream, tracks };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const contexts: { close: ReturnType<typeof vi.fn> }[] = [];
class FakeAudioContext {
  close = vi.fn(() => Promise.resolve());
  constructor() {
    contexts.push(this);
  }
  createAnalyser() {
    return { fftSize: 0, getByteTimeDomainData: vi.fn() };
  }
  createMediaStreamSource() {
    return { connect: vi.fn() };
  }
}

afterEach(() => {
  contexts.length = 0;
  vi.unstubAllGlobals();
});

describe('webPrejoinDevices', () => {
  it('stops a stream that resolves after release()', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const pending = deferred<MediaStream>();
    const devices = webPrejoinDevices({ getUserMedia: () => pending.promise }, true);
    const result = devices.check('video');
    devices.release();
    const { stream, tracks } = fakeStream(['audio', 'video']);
    pending.resolve(stream);
    expect((await result).ok).toBe(false);
    for (const t of tracks) expect(t.stop).toHaveBeenCalled();
    expect(devices.previewStream?.()).toBeNull();
    expect(contexts).toHaveLength(0); // never metered
  });

  it('stops the orphaned stream when the camera is switched mid-check', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    const first = deferred<MediaStream>();
    const second = deferred<MediaStream>();
    const calls = [first, second];
    const devices = webPrejoinDevices({ getUserMedia: () => calls.shift()!.promise }, true);
    const video = devices.check('video');
    const audio = devices.check('audio'); // the camera was switched off
    const late = fakeStream(['audio', 'video']);
    const current = fakeStream(['audio']);
    second.resolve(current.stream);
    expect((await audio).ok).toBe(true);
    first.resolve(late.stream);
    await video;
    for (const t of late.tracks) expect(t.stop).toHaveBeenCalled();
    for (const t of current.tracks) expect(t.stop).not.toHaveBeenCalled();
    expect(devices.previewStream?.()).toBe(current.stream);
    // Releasing stops the current stream and closes its AudioContext.
    devices.release();
    for (const t of current.tracks) expect(t.stop).toHaveBeenCalled();
    expect(contexts).toHaveLength(1);
    expect(contexts[0].close).toHaveBeenCalled();
  });

  it('stops a late audio-only fallback stream too', async () => {
    const fallback = deferred<MediaStream>();
    let n = 0;
    const devices = webPrejoinDevices(
      {
        getUserMedia: () => (n++ === 0 ? Promise.reject(Object.assign(new Error('no camera'), { name: 'NotFoundError' })) : fallback.promise),
      },
      true,
    );
    const result = devices.check('video');
    await vi.waitFor(() => expect(n).toBe(2)); // the microphone-only retry is pending
    devices.release();
    const { stream, tracks } = fakeStream(['audio']);
    fallback.resolve(stream);
    expect((await result).ok).toBe(false);
    for (const t of tracks) expect(t.stop).toHaveBeenCalled();
    expect(devices.previewStream?.()).toBeNull();
  });
});
