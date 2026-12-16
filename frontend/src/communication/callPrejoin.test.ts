import { expect, it } from 'vitest';
import { browserPeerConnection, webPrejoin } from './callPrejoin';

function scope(options: {
  secure?: boolean;
  permissions?: Record<string, string> | 'throws';
  devices?: { kind: string }[] | 'missing';
  online?: boolean;
}) {
  return {
    isSecureContext: options.secure ?? true,
    crypto: { subtle: { digest: () => undefined } },
    navigator: {
      onLine: options.online ?? true,
      permissions: {
        query: async ({ name }: { name: string }) => {
          if (options.permissions === 'throws') throw new TypeError(`${name} is not a valid permission name`);
          return { state: options.permissions?.[name] ?? 'prompt' };
        },
      },
      mediaDevices: {
        getUserMedia: async () => ({}),
        ...(options.devices === 'missing' ? {} : { enumerateDevices: async () => options.devices ?? [] }),
      },
    },
  } as never;
}

const devices = [{ kind: 'audioinput' }, { kind: 'videoinput' }, { kind: 'audiooutput' }];

it('reads permission state, device presence and the online flag', async () => {
  expect(await webPrejoin('video', scope({ devices, permissions: { microphone: 'granted', camera: 'granted' } }))).toMatchObject({ ok: true, audioOnly: false });
  expect((await webPrejoin('audio', scope({ devices, permissions: { microphone: 'denied' } }))).blocking).toMatch(/Microphone access is off/);
  expect((await webPrejoin('audio', scope({ devices: [{ kind: 'videoinput' }], permissions: { microphone: 'granted' } }))).blocking).toMatch(/No microphone/);
  // Before permission a browser may list no microphone: the join goes on and asks.
  expect(await webPrejoin('audio', scope({ devices: [{ kind: 'videoinput' }], permissions: { microphone: 'prompt' } }))).toMatchObject({ ok: true });
  expect((await webPrejoin('audio', scope({ devices, online: false }))).blocking).toMatch(/offline/);
  expect((await webPrejoin('audio', scope({ devices, secure: false }))).blocking).toMatch(/secure HTTPS/);
  expect(await webPrejoin('video', scope({ devices, permissions: { microphone: 'granted', camera: 'denied' } }))).toMatchObject({ ok: true, audioOnly: true });
  expect(await webPrejoin('video', scope({ devices: [{ kind: 'audioinput' }] }))).toMatchObject({ ok: true, audioOnly: true });
});

it('never blocks on what the browser cannot tell', async () => {
  expect(await webPrejoin('video', scope({ permissions: 'throws', devices: 'missing' }))).toMatchObject({ ok: true, audioOnly: false });
});

it('offers a peer connection factory only when the browser has one', () => {
  expect(browserPeerConnection({} as never)).toBeUndefined();
  class Peer {
    constructor(public config: unknown) {}
  }
  const factory = browserPeerConnection({ RTCPeerConnection: Peer } as never)!;
  expect((factory({ iceServers: [] }) as unknown as Peer).config).toEqual({ iceServers: [] });
});
