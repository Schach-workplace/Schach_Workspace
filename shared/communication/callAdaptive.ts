// Adaptive subscriptions, codecs and audio-first (Connect 2.0 T029.03).
// Pure: the clients pass plain values in and apply the result.

import { CALL_MEDIA_FLAGS_OFF, callConnectOptions, parseCallRtc, type CallMediaFlags } from "./callRtc";

export type CallPlatform = "web" | "android" | "ios";
export type CallVideoCodec = "vp8" | "h264";

/**
 * VP8 is the default everywhere (every LiveKit client decodes it in
 * software). Native iOS prefers H.264 for the hardware encoder when the
 * device reports it; any platform falls back to what it supports.
 */
export function selectVideoCodec(platform: CallPlatform, supported?: readonly string[]): CallVideoCodec {
  const order: CallVideoCodec[] = platform === "ios" ? ["h264", "vp8"] : ["vp8", "h264"];
  if (!supported?.length) return order[0];
  const names = supported.map((codec) => codec.toLowerCase().replace(/^video\//, ""));
  return order.find((codec) => names.includes(codec)) ?? order[0];
}

/** Audio is sent with high network priority, video with low: audio first. */
export const CALL_AUDIO_PRESET = { maxBitrate: 32_000, priority: "high" as const };

/**
 * How long LiveKit repairs a lost link by itself. Then the call takes over
 * with a fresh grant (callReconnect) and ends in time when that fails too.
 * LiveKit's own policy goes on for minutes when only the media is blocked.
 */
export const CALL_LINK_REPAIR_MS = 10_000;
const reconnectPolicy = {
  nextRetryDelayInMs({ retryCount, elapsedMs }: { retryCount: number; elapsedMs: number }): number | null {
    if (elapsedMs >= CALL_LINK_REPAIR_MS) return null;
    // The first try is spread, so that a mass drop does not come back in one moment.
    return retryCount === 0 ? Math.random() * 500 : Math.min(4_000, 300 * retryCount ** 2);
  },
};

/**
 * LiveKit room options. Adaptive stream sizes each subscription to its
 * on-screen element and pauses hidden ones; LiveKit's default simulcast
 * lets the SFU drop a receiver on a weak link to a lower layer without
 * affecting others; RED and DTX protect and save audio. Dynacast and the
 * codec preference are gated (CallMediaFlags, off by default): until the
 * mixed-client compatibility lab test passes, LiveKit's defaults apply
 * (no dynacast, VP8 with its backup codec rule).
 */
export function callRoomOptions(
  kind: string,
  platform: CallPlatform,
  supportedCodecs?: readonly string[],
  flags: CallMediaFlags = CALL_MEDIA_FLAGS_OFF,
) {
  const native = platform !== "web";
  return {
    reconnectPolicy,
    adaptiveStream: true,
    dynacast: flags.dynacast,
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    videoCaptureDefaults: {
      resolution: native ? { width: 960, height: 540, frameRate: 24 } : { width: 1280, height: 720, frameRate: 30 },
    },
    publishDefaults: {
      ...(flags.codecPreference ? { videoCodec: selectVideoCodec(platform, supportedCodecs) } : {}),
      red: true,
      dtx: true,
      audioPreset: CALL_AUDIO_PRESET,
      videoEncoding: native
        ? { maxBitrate: 1_200_000, maxFramerate: 24, priority: "low" as const }
        : { maxBitrate: 1_700_000, maxFramerate: 30, priority: "low" as const },
    },
  };
}

/**
 * Room options, connect options and the parsed grant for one connection
 * (web and native): stable values the clients memoise per connection.
 */
export function callRoomSetup(kind: string, rawRtc: unknown, platform: CallPlatform, supportedCodecs?: readonly string[]) {
  const rtc = parseCallRtc(rawRtc);
  return { rtc, options: callRoomOptions(kind, platform, supportedCodecs, rtc.media), connectOptions: callConnectOptions(rtc) };
}

/**
 * How long a video call waits for the microphone before publishing the
 * camera anyway, counted from the signal connection (a slow join does not
 * use it up).
 */
export const AUDIO_FIRST_CAMERA_DELAY_MS = 4_000;

/**
 * Audio-first join: the camera is published only after the microphone (or,
 * if the microphone cannot publish, after a short wait), never in an audio
 * call, and never when prejoin decided on audio only.
 */
export function shouldPublishCamera(state: {
  kind: string;
  audioOnly: boolean;
  microphonePublished: boolean;
  /** Since the signal connection (0 before it). */
  elapsedMs: number;
  alreadyRequested: boolean;
}) {
  if (state.kind !== "video" || state.audioOnly || state.alreadyRequested) return false;
  return state.microphonePublished || state.elapsedMs >= AUDIO_FIRST_CAMERA_DELAY_MS;
}

export type CallConnectionQuality = "excellent" | "good" | "poor" | "lost" | "unknown";
export type RemoteVideoCap = "high" | "medium" | "low" | "off";

const CAP_ORDER: RemoteVideoCap[] = ["off", "low", "medium", "high"];

/**
 * The most remote video this device asks for at a given connection
 * quality. A worse link applies at once (audio keeps flowing: "lost" turns
 * remote video off); recovery climbs one step per quality report.
 */
export function nextRemoteVideoCap(previous: RemoteVideoCap, quality: CallConnectionQuality): RemoteVideoCap {
  const target: RemoteVideoCap =
    quality === "lost" ? "off" : quality === "poor" ? "low" : quality === "good" ? "medium" : "high";
  const from = CAP_ORDER.indexOf(previous);
  const to = CAP_ORDER.indexOf(target);
  return to <= from ? target : CAP_ORDER[from + 1];
}

export function remoteVideoNotice(cap: RemoteVideoCap) {
  if (cap === "off") return "Your connection is weak: video is paused to keep the audio going.";
  if (cap === "low") return "Your connection is weak: video quality is reduced.";
  return "";
}

/** LiveKit's ConnectionQuality values map onto the server's closed set. */
export function connectionQuality(value: unknown): CallConnectionQuality {
  return value === "excellent" || value === "good" || value === "poor" || value === "lost" ? value : "unknown";
}
