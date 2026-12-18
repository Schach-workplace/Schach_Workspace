import {
  evaluatePrejoin,
  type PrejoinPermission,
  type PrejoinResult,
  type ProbePeerConnection,
} from '../../../shared/communication/callMedia';
import { browserCapabilities, type BrowserCapabilities } from '../../../shared/communication/readiness';

type PrejoinScope = typeof globalThis & {
  navigator?: Navigator;
  RTCPeerConnection?: new (config: RTCConfiguration) => RTCPeerConnection;
};

async function permission(scope: PrejoinScope, name: 'microphone' | 'camera'): Promise<PrejoinPermission> {
  try {
    // Firefox and older Safari do not know these names: unknown, not denied.
    const status = await scope.navigator?.permissions?.query({ name: name as PermissionName });
    const state = status?.state;
    return state === 'granted' || state === 'denied' || state === 'prompt' ? state : 'unknown';
  } catch {
    return 'unknown';
  }
}

async function deviceCounts(scope: PrejoinScope) {
  try {
    const list = await scope.navigator?.mediaDevices?.enumerateDevices?.();
    if (!Array.isArray(list)) return { audioInputs: null, videoInputs: null };
    return {
      audioInputs: list.filter((device) => device.kind === 'audioinput').length,
      videoInputs: list.filter((device) => device.kind === 'videoinput').length,
    };
  } catch {
    return { audioInputs: null, videoInputs: null };
  }
}

/**
 * Browser prejoin check (T029.02), run before the join token is requested:
 * secure origin and media API, microphone and camera permission state,
 * device presence and the browser's online flag. Anything the browser
 * cannot tell is "unknown" and never blocks; the decision itself is shared
 * with the native client (evaluatePrejoin).
 */
export async function webPrejoin(
  kind: string,
  scope: PrejoinScope = globalThis as PrejoinScope,
  // The page's own capability preflight (T005), when it has one.
  known?: BrowserCapabilities,
  allowMutedJoin = false,
): Promise<PrejoinResult> {
  const capabilities = known ?? browserCapabilities(scope as never);
  const [microphone, camera, devices] = await Promise.all([
    permission(scope, 'microphone'),
    kind === 'video' ? permission(scope, 'camera') : Promise.resolve<PrejoinPermission>('unknown'),
    deviceCounts(scope),
  ]);
  return evaluatePrejoin({
    kind,
    platform: 'web',
    secureContext: capabilities.secureContext,
    userMedia: capabilities.userMedia,
    microphone,
    camera,
    ...devices,
    online: scope.navigator?.onLine === false ? false : null,
    allowMutedJoin,
  });
}

/** RTCPeerConnection for the ICE route probe, when the browser has one. */
export function browserPeerConnection(scope: PrejoinScope = globalThis as PrejoinScope) {
  const Peer = scope.RTCPeerConnection;
  if (typeof Peer !== 'function') return undefined;
  return (config: { iceServers: unknown[] }) =>
    new Peer(config as RTCConfiguration) as unknown as ProbePeerConnection;
}
