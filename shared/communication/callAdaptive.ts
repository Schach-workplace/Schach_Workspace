// Adaptive subscriptions, codecs and audio-first (Connect 2.0 T029.03).
// Pure: the clients pass plain values in and apply the result.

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
 * LiveKit room options. Adaptive stream sizes each subscription to its
 * on-screen element and pauses hidden ones; dynacast stops publishing
 * simulcast layers nobody subscribes to; simulcast lets the SFU drop a
 * receiver on a weak link to a lower layer without affecting others; RED
 * and DTX protect and save audio.
 */
export function callRoomOptions(kind: string, platform: CallPlatform, supportedCodecs?: readonly string[]) {
  const native = platform !== "web";
  const video = kind === "video";
  return {
    adaptiveStream: true,
    dynacast: true,
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    videoCaptureDefaults: {
      resolution: native ? { width: 960, height: 540, frameRate: 24 } : { width: 1280, height: 720, frameRate: 30 },
    },
    publishDefaults: {
      simulcast: video,
      videoCodec: selectVideoCodec(platform, supportedCodecs),
      backupCodec: false,
      red: true,
      dtx: true,
      audioPreset: CALL_AUDIO_PRESET,
      videoEncoding: native
        ? { maxBitrate: 1_200_000, maxFramerate: 24, priority: "low" as const }
        : { maxBitrate: 1_700_000, maxFramerate: 30, priority: "low" as const },
    },
  };
}

/** How long a video call waits for the microphone before publishing the camera anyway. */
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
