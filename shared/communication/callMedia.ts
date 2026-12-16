// RTC connectivity and adaptive media on the client (Connect 2.0 T029).
// Pure policy shared by web and native: ICE routes from the join grant
// (T029.01), prejoin checks (T029.02), adaptive subscription, codec and
// audio-first rules (T029.03), and join timing plus bounded WebRTC stats
// (T029.04). Nothing here imports a LiveKit or WebRTC package: the clients
// pass plain objects in and apply the result.

import { insecureContextMessage } from "./readiness";

// ---------------------------------------------------------------------------
// T029.01: ICE routes delivered with the join grant

export interface CallIceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export interface CallRtcGrant {
  iceServers: CallIceServer[];
  iceTransportPolicy: "all" | "relay";
  relayExpiresAt?: string;
}

const ICE_URL = /^(stun|stuns|turn|turns):[^\s@/#]+$/;

/**
 * The ICE part of a join grant (`rtc` on the token answer). Malformed
 * entries are dropped. A missing block (older server) or an empty list
 * means "use the servers LiveKit sends itself".
 */
export function parseCallRtc(raw: unknown): CallRtcGrant {
  const out: CallRtcGrant = { iceServers: [], iceTransportPolicy: "all" };
  if (!raw || typeof raw !== "object") return out;
  const value = raw as { iceServers?: unknown; iceTransportPolicy?: unknown; relayExpiresAt?: unknown };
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
 * announces, so they are only set when the server delivered some.
 */
export function callConnectOptions(rtc: CallRtcGrant) {
  const options: {
    autoSubscribe: boolean;
    peerConnectionTimeout: number;
    rtcConfig?: { iceServers: CallIceServer[]; iceTransportPolicy: "all" | "relay" };
  } = { autoSubscribe: true, peerConnectionTimeout: CALL_PEER_TIMEOUT_MS };
  if (rtc.iceServers.length)
    options.rtcConfig = { iceServers: rtc.iceServers, iceTransportPolicy: rtc.iceTransportPolicy };
  return options;
}

// ---------------------------------------------------------------------------
// T029.02: prejoin capability and permission check

export type PrejoinPermission = "granted" | "denied" | "prompt" | "unknown";

export interface PrejoinInput {
  kind: string;
  platform: CallPlatform;
  /** Web only: an insecure origin cannot capture media. */
  secureContext?: boolean;
  userMedia?: boolean;
  microphone: PrejoinPermission;
  camera: PrejoinPermission;
  /** Device counts; null when the platform cannot tell before permission. */
  audioInputs: number | null;
  videoInputs: number | null;
  /** false only when the device is known to be offline. */
  online: boolean | null;
}

export interface PrejoinResult {
  ok: boolean;
  /** Why joining is not possible now ("" when ok). */
  blocking: string;
  /** Joins, but with audio only, and says why ("" for none). */
  audioOnly: boolean;
  warning: string;
}

function settingsPlace(platform: CallPlatform) {
  return platform === "web" ? "your browser's site settings" : "the device Settings";
}

/** One decision for both clients: what blocks a join and what degrades it. */
export function evaluatePrejoin(input: PrejoinInput): PrejoinResult {
  const block = (blocking: string): PrejoinResult => ({ ok: false, blocking, audioOnly: false, warning: "" });
  if (input.secureContext === false) return block(insecureContextMessage);
  if (input.userMedia === false)
    return block("This browser cannot use your microphone or camera. Update it or use another browser.");
  if (input.online === false)
    return block("You are offline. Connect to Wi-Fi or mobile data, then join the call.");
  if (input.microphone === "denied")
    return block(`Microphone access is off for Workspace. Allow it in ${settingsPlace(input.platform)} to join calls.`);
  if (input.audioInputs === 0) return block("No microphone was found. Connect a microphone or headset to join the call.");
  if (input.kind !== "video") return { ok: true, blocking: "", audioOnly: false, warning: "" };
  if (input.camera === "denied")
    return {
      ok: true,
      blocking: "",
      audioOnly: true,
      warning: `Camera access is off for Workspace, so you joined with audio only. Allow it in ${settingsPlace(input.platform)} to share video.`,
    };
  if (input.videoInputs === 0)
    return { ok: true, blocking: "", audioOnly: true, warning: "No camera was found, so you joined with audio only." };
  return { ok: true, blocking: "", audioOnly: false, warning: "" };
}

// ---------------------------------------------------------------------------
// T029.03: adaptive subscriptions, codecs and audio-first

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
export const CALL_PEER_TIMEOUT_MS = 15_000;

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

// ---------------------------------------------------------------------------
// Call status without a false "Connected" (QA-029-02)

export interface CallStatusInput {
  failed: boolean;
  reconnecting: boolean;
  ringing: boolean;
  /** Remote media reached this device (subscribed or decoded). */
  remoteMedia: boolean;
}

export function callStatusLabel(state: CallStatusInput) {
  if (state.failed) return "Could not connect";
  if (state.reconnecting) return "Reconnecting…";
  if (state.ringing) return "Ringing…";
  return state.remoteMedia ? "Connected" : "Connecting…";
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

// ---------------------------------------------------------------------------
// T029.04: join timing and WebRTC stats

export type JoinMark = "signaling" | "mediaActive" | "firstAudio" | "firstVideo";

const JOIN_MAX_MS = 600_000;

/** Join durations from the moment the device asked to join (first value wins). */
export function createJoinTimer(now: () => number = () => Date.now()) {
  const start = now();
  const marks: Partial<Record<JoinMark, number>> = {};
  return {
    mark(name: JoinMark) {
      if (marks[name] === undefined) marks[name] = Math.min(JOIN_MAX_MS, Math.max(0, Math.round(now() - start)));
    },
    has(name: JoinMark) {
      return marks[name] !== undefined;
    },
    durations() {
      const out: { signalingMs?: number; mediaActiveMs?: number; firstAudioMs?: number; firstVideoMs?: number } = {};
      if (marks.signaling !== undefined) out.signalingMs = marks.signaling;
      if (marks.mediaActive !== undefined) out.mediaActiveMs = marks.mediaActive;
      if (marks.firstAudio !== undefined) out.firstAudioMs = marks.firstAudio;
      if (marks.firstVideo !== undefined) out.firstVideoMs = marks.firstVideo;
      return out;
    },
  };
}

/** The closed sample the server accepts (backend callStatsInput). */
export interface CallStatsSample {
  kind: "join" | "interval" | "final";
  candidateType?: "host" | "srflx" | "prflx" | "relay";
  protocol?: "udp" | "tcp";
  relayProtocol?: "udp" | "tcp" | "tls";
  quality?: CallConnectionQuality;
  rttMs?: number;
  jitterMs?: number;
  lossPermille?: number;
  inKbps?: number;
  outKbps?: number;
  frameRate?: number;
  frameHeight?: number;
  concealedPermille?: number;
  signalingMs?: number;
  mediaActiveMs?: number;
  firstAudioMs?: number;
  firstVideoMs?: number;
}

/** Interval between stats samples (the server keeps at most one per 5 s). */
export const CALL_STATS_INTERVAL_MS = 15_000;
/** How often first decoded frames are looked for until both are seen. */
export const CALL_DECODE_POLL_MS = 1_000;

type Stat = Record<string, unknown> & { id?: string; type?: string; timestamp?: number };

export interface StatsCounters {
  timestamp: number;
  bytesIn: number;
  bytesOut: number;
}

export interface StatsSummary {
  sample: Omit<CallStatsSample, "kind">;
  audioDecoded: boolean;
  videoDecoded: boolean;
  counters: StatsCounters;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const bounded = (v: number | undefined, max: number) =>
  v === undefined ? undefined : Math.min(max, Math.max(0, Math.round(v)));

/** Flattens RTCStatsReport-like inputs (Map, iterable or array) into one list without duplicates. */
export function flattenStats(reports: readonly unknown[]): Stat[] {
  const seen = new Map<string, Stat>();
  let anonymous = 0;
  for (const report of reports) {
    if (!report) continue;
    const values: unknown[] =
      typeof (report as { values?: unknown }).values === "function"
        ? [...(report as Map<string, unknown>).values()]
        : Array.isArray(report)
          ? report
          : [];
    for (const value of values) {
      if (!value || typeof value !== "object") continue;
      const stat = value as Stat;
      seen.set(typeof stat.id === "string" ? stat.id : `anon-${anonymous++}`, stat);
    }
  }
  return [...seen.values()];
}

/**
 * Reduces getStats() output to the closed, bounded sample. Only classes
 * and numbers leave this function: never an address, port, candidate id,
 * SSRC, track id or codec parameter.
 */
export function summarizeStats(reports: readonly unknown[], previous?: StatsCounters, now = Date.now()): StatsSummary {
  const stats = flattenStats(reports);
  const byId = new Map(stats.filter((s) => typeof s.id === "string").map((s) => [s.id as string, s]));
  const transport = stats.find((s) => s.type === "transport" && typeof s.selectedCandidatePairId === "string");
  const pairs = stats.filter((s) => s.type === "candidate-pair");
  const pair =
    (transport && byId.get(transport.selectedCandidatePairId as string)) ??
    pairs.find((s) => s.selected === true) ??
    pairs.find((s) => s.nominated === true && s.state === "succeeded");
  const sample: Omit<CallStatsSample, "kind"> = {};
  if (pair) {
    const local = byId.get(pair.localCandidateId as string);
    const type = local?.candidateType;
    if (type === "host" || type === "srflx" || type === "prflx" || type === "relay") sample.candidateType = type;
    const protocol = local?.protocol;
    if (protocol === "udp" || protocol === "tcp") sample.protocol = protocol;
    const relay = local?.relayProtocol;
    if (type === "relay" && (relay === "udp" || relay === "tcp" || relay === "tls")) sample.relayProtocol = relay;
    const rtt = num(pair.currentRoundTripTime);
    if (rtt !== undefined) sample.rttMs = bounded(rtt * 1000, 60_000);
  }
  let audioDecoded = false;
  let videoDecoded = false;
  let bytesIn = 0;
  let bytesOut = 0;
  let lost = 0;
  let received = 0;
  let concealed = 0;
  let samples = 0;
  for (const s of stats) {
    const kind = s.kind ?? s.mediaType;
    if (s.type === "inbound-rtp") {
      bytesIn += num(s.bytesReceived) ?? 0;
      if (kind === "audio") {
        const total = num(s.totalSamplesReceived) ?? 0;
        if (total > 0) audioDecoded = true;
        samples += total;
        concealed += num(s.concealedSamples) ?? 0;
        lost += Math.max(0, num(s.packetsLost) ?? 0);
        received += num(s.packetsReceived) ?? 0;
        const jitter = num(s.jitter);
        if (jitter !== undefined) sample.jitterMs = bounded(Math.max(sample.jitterMs ?? 0, jitter * 1000), 60_000);
      } else if (kind === "video") {
        if ((num(s.framesDecoded) ?? 0) > 0) videoDecoded = true;
        const fps = num(s.framesPerSecond);
        if (fps !== undefined) sample.frameRate = bounded(Math.max(sample.frameRate ?? 0, fps), 240);
        const height = num(s.frameHeight);
        if (height !== undefined) sample.frameHeight = bounded(Math.max(sample.frameHeight ?? 0, height), 4320);
      }
    } else if (s.type === "outbound-rtp") {
      bytesOut += num(s.bytesSent) ?? 0;
    }
  }
  if (received + lost > 0) sample.lossPermille = bounded((lost / (received + lost)) * 1000, 1000);
  if (samples > 0) sample.concealedPermille = bounded((concealed / samples) * 1000, 1000);
  const counters = { timestamp: now, bytesIn, bytesOut };
  if (previous && now > previous.timestamp) {
    const seconds = (now - previous.timestamp) / 1000;
    if (bytesIn >= previous.bytesIn) sample.inKbps = bounded(((bytesIn - previous.bytesIn) * 8) / 1000 / seconds, 100_000);
    if (bytesOut >= previous.bytesOut)
      sample.outKbps = bounded(((bytesOut - previous.bytesOut) * 8) / 1000 / seconds, 100_000);
  }
  return { sample, audioDecoded, videoDecoded, counters };
}

/** LiveKit's ConnectionQuality values map onto the server's closed set. */
export function connectionQuality(value: unknown): CallConnectionQuality {
  return value === "excellent" || value === "good" || value === "poor" || value === "lost" ? value : "unknown";
}
