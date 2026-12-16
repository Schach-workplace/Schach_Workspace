// Join timing and bounded WebRTC stats (Connect 2.0 T029.04). Only classes
// and numbers leave this module: never an address, port or identifier.

import type { CallConnectionQuality } from "./callAdaptive";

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
