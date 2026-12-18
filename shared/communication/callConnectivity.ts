// Call status without a false "Connected" and actionable connectivity
// failures (Connect 2.0 T029, QA-029-02). Pure apart from the injected
// peer connection used by the ICE probe.

import type { CallIceServer, CallRtcGrant } from "./callRtc";

export interface CallStatusInput {
  failed: boolean;
  reconnecting: boolean;
  ringing: boolean;
  /** Remote media reached this device (subscribed or decoded). */
  remoteMedia: boolean;
  /** The local transport is connected and a remote participant is active. */
  activeRoom?: boolean;
}

export function callStatusLabel(state: CallStatusInput) {
  if (state.failed) return "Could not connect";
  if (state.reconnecting) return "Reconnecting…";
  if (state.ringing) return "Ringing…";
  if (state.remoteMedia) return "Connected";
  return state.activeRoom ? "In call" : "Connecting…";
}

/** How long a device may stay without a connected media transport before the join is a failure. */
export const CALL_MEDIA_DEADLINE_MS = 30_000;

export type IceProbeResult = "relay" | "direct" | "none" | "skipped";

/**
 * Whether an error from joining means the media path could not be
 * established (LiveKit ConnectionError: signal or peer connection), as
 * opposed to a device or permission error while publishing.
 */
export function isConnectivityError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  if (name === "NotAllowedError" || name === "NotFoundError" || name === "NotReadableError") return false;
  if (name === "ConnectionError") return true;
  return (
    typeof message === "string" &&
    /(pc connection|peer ?connection|ice |could not establish|timed? ?out|websocket|signal connection)/i.test(message)
  );
}

const LOCAL_MEDIA_ERROR_NAMES = new Set([
  "NotAllowedError",
  "NotFoundError",
  "NotReadableError",
  "OverconstrainedError",
  "AbortError",
  "SecurityError",
  "TrackStartError",
  "DevicesNotFoundError",
  "PermissionDeniedError",
]);

/**
 * Whether an error comes from opening this device's own microphone or
 * camera. The room reports those through the same handler as a failed join,
 * also on a connection whose transport is fine (T033).
 */
export function isLocalMediaError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const { name } = error as { name?: unknown };
  return typeof name === "string" && LOCAL_MEDIA_ERROR_NAMES.has(name);
}

/**
 * The actionable failure for a device whose media transport never
 * connected, or "" while it may still connect. The probe says whether any
 * route (direct or relay) was reachable from this network.
 */
export function connectivityFailureMessage(state: {
  connectError: boolean;
  connected: boolean;
  elapsedMs: number;
  relayOffered: boolean;
  probe?: IceProbeResult;
}) {
  if (state.connected) return "";
  if (!state.connectError && state.elapsedMs < CALL_MEDIA_DEADLINE_MS) return "";
  if (state.probe === "relay")
    return "Could not connect the call's audio and video even though a relay route is reachable. Leave and join again; if it keeps failing, tell your workspace operator.";
  if (!state.relayOffered || state.probe === "none")
    return "Could not connect the call's audio and video: this network seems to block calls. Try another network (for example mobile data) or ask your workspace operator to enable a TURN relay on port 443.";
  return "Could not connect the call's audio and video. Check your connection, then leave and join again.";
}

/**
 * Gathers ICE candidates with the grant's servers for a few seconds and
 * reports whether a relay (or at least a direct server-reflexive/host)
 * route exists. The factory is injected so tests and both platforms can
 * provide RTCPeerConnection.
 */
export async function probeIceRoutes(
  rtc: CallRtcGrant,
  createPeerConnection: ((config: { iceServers: CallIceServer[] }) => ProbePeerConnection) | undefined,
  timeoutMs = 4_000,
): Promise<IceProbeResult> {
  if (!createPeerConnection || !rtc.iceServers.length) return "skipped";
  let pc: ProbePeerConnection | undefined;
  try {
    pc = createPeerConnection({ iceServers: rtc.iceServers });
    const types = new Set<string>();
    const done = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      pc!.onicecandidate = (event) => {
        const candidate = event?.candidate?.candidate;
        if (!candidate) {
          clearTimeout(timer);
          resolve();
          return;
        }
        const type = / typ (\w+)/.exec(candidate)?.[1];
        if (type) types.add(type);
      };
    });
    pc.createDataChannel("probe");
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await done;
    if (types.has("relay")) return "relay";
    return types.has("srflx") ? "direct" : "none";
  } catch {
    return "skipped";
  } finally {
    try {
      pc?.close();
    } catch {
      /* closing a probe never matters */
    }
  }
}

export interface ProbePeerConnection {
  onicecandidate: ((event: { candidate?: { candidate?: string } | null } | null) => void) | null;
  createDataChannel(label: string): unknown;
  createOffer(): Promise<unknown>;
  setLocalDescription(description: unknown): Promise<void>;
  close(): void;
}
