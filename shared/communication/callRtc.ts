// ICE routes delivered with the join grant (Connect 2.0 T029.01). Pure:
// no LiveKit or WebRTC import; the clients apply the result.

export interface CallIceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/**
 * Media features that ship off until the mixed-client compatibility lab
 * test (L029-COMPAT) passes with them on; the server turns them on
 * (CALL_MEDIA_DYNACAST, CALL_MEDIA_CODEC_PREFERENCE).
 */
export interface CallMediaFlags {
  dynacast: boolean;
  /** Prefer H.264 on iOS (hardware encoder) instead of LiveKit's VP8 default. */
  codecPreference: boolean;
}

export const CALL_MEDIA_FLAGS_OFF: CallMediaFlags = Object.freeze({ dynacast: false, codecPreference: false });

export interface CallRtcGrant {
  iceServers: CallIceServer[];
  iceTransportPolicy: "all" | "relay";
  relayExpiresAt?: string;
  media: CallMediaFlags;
}

const ICE_URL = /^(stun|stuns|turn|turns):[^\s@/#]+$/;

/**
 * The ICE part of a join grant (`rtc` on the token answer). Malformed
 * entries are dropped. A missing block (older server) or an empty list
 * means "use the servers LiveKit sends itself".
 */
export function parseCallRtc(raw: unknown): CallRtcGrant {
  const out: CallRtcGrant = { iceServers: [], iceTransportPolicy: "all", media: { ...CALL_MEDIA_FLAGS_OFF } };
  if (!raw || typeof raw !== "object") return out;
  const value = raw as { iceServers?: unknown; iceTransportPolicy?: unknown; relayExpiresAt?: unknown; media?: unknown };
  if (value.media && typeof value.media === "object") {
    const media = value.media as { dynacast?: unknown; codecPreference?: unknown };
    out.media = { dynacast: media.dynacast === true, codecPreference: media.codecPreference === true };
  }
  for (const entry of Array.isArray(value.iceServers) ? value.iceServers : []) {
    if (!entry || typeof entry !== "object") continue;
    const server = entry as { urls?: unknown; username?: unknown; credential?: unknown };
    const urls = (Array.isArray(server.urls) ? server.urls : [server.urls]).filter(
      (url): url is string => typeof url === "string" && ICE_URL.test(url),
    );
    if (!urls.length) continue;
    const relay = urls.some((url) => url.startsWith("turn"));
    const hasCredential = typeof server.username === "string" && typeof server.credential === "string";
    if (relay && !hasCredential) continue;
    out.iceServers.push(
      hasCredential
        ? { urls, username: server.username as string, credential: server.credential as string }
        : { urls },
    );
  }
  const relayAvailable = out.iceServers.some((server) => server.urls.some((url) => url.startsWith("turn")));
  if (value.iceTransportPolicy === "relay" && relayAvailable) out.iceTransportPolicy = "relay";
  if (typeof value.relayExpiresAt === "string") out.relayExpiresAt = value.relayExpiresAt;
  return out;
}

export function hasRelay(rtc: CallRtcGrant) {
  return rtc.iceServers.some((server) => server.urls.some((url) => url.startsWith("turn")));
}

/**
 * LiveKit connect options. Client ICE servers replace the ones LiveKit
 * announces (including LiveKit's own TURN relay), so they are only set
 * when the grant carries a relay; STUN servers alone are not applied.
 */
export function callConnectOptions(rtc: CallRtcGrant) {
  const options: {
    autoSubscribe: boolean;
    peerConnectionTimeout: number;
    rtcConfig?: { iceServers: CallIceServer[]; iceTransportPolicy: "all" | "relay" };
  } = { autoSubscribe: true, peerConnectionTimeout: CALL_PEER_TIMEOUT_MS };
  if (hasRelay(rtc))
    options.rtcConfig = { iceServers: rtc.iceServers, iceTransportPolicy: rtc.iceTransportPolicy };
  return options;
}

/** How long LiveKit waits for the peer connection before the join fails. */
export const CALL_PEER_TIMEOUT_MS = 15_000;
