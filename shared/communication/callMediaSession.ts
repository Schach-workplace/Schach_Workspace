// One call's media supervision on the client (Connect 2.0 T029.03/.04),
// shared by web and native. It listens to a LiveKit room (passed in as a
// structural type, so this module imports no SDK), publishes the camera
// after the microphone (audio first), caps remote video on a weak link,
// detects the first decoded remote audio/video, samples bounded WebRTC stats
// and turns a media path that never connects into an actionable failure.
// Everything is reported through the T028 participant reporter.

import type { CallReporter } from "./callLifecycle";
import {
  CALL_DECODE_POLL_MS,
  CALL_MEDIA_DEADLINE_MS,
  CALL_STATS_INTERVAL_MS,
  connectionQuality,
  connectivityFailureMessage,
  createJoinTimer,
  hasRelay,
  isConnectivityError,
  nextRemoteVideoCap,
  probeIceRoutes,
  remoteVideoNotice,
  shouldPublishCamera,
  summarizeStats,
  type CallConnectionQuality,
  type CallRtcGrant,
  type ProbePeerConnection,
  type RemoteVideoCap,
  type StatsCounters,
} from "./callMedia";

/** livekit-client RoomEvent values used here (checked against the SDK in the web suite). */
export const CALL_ROOM_EVENTS = {
  SignalConnected: "signalConnected",
  Connected: "connected",
  LocalTrackPublished: "localTrackPublished",
  TrackPublished: "trackPublished",
  TrackSubscribed: "trackSubscribed",
  ConnectionQualityChanged: "connectionQualityChanged",
  Reconnecting: "reconnecting",
  Reconnected: "reconnected",
} as const;

/** livekit-client VideoQuality values. */
export const CALL_VIDEO_QUALITY = { low: 0, medium: 1, high: 2 } as const;

type StatsTrack = { getRTCStatsReport?: () => Promise<unknown> };
export interface MediaPublicationLike {
  kind?: string;
  source?: string;
  track?: StatsTrack | null;
  setEnabled?: (enabled: boolean) => void;
  setVideoQuality?: (quality: number) => void;
}
interface ParticipantLike {
  trackPublications?: Map<string, MediaPublicationLike>;
}
export interface MediaRoomLike {
  on(event: string, listener: (...args: any[]) => void): unknown;
  off(event: string, listener: (...args: any[]) => void): unknown;
  localParticipant?: ParticipantLike & { setCameraEnabled?: (enabled: boolean) => Promise<unknown> };
  remoteParticipants?: Map<string, ParticipantLike>;
}

export interface CallMediaState {
  /** The media transport connected (LiveKit "connected"). */
  connected: boolean;
  /** Remote media reached this device (subscribed or decoded). */
  remoteMedia: boolean;
  reconnecting: boolean;
  /** Actionable failure text ("" while not failed). */
  failure: string;
  /** Non-blocking notice (weak link, camera could not start). */
  notice: string;
}

export interface CallMediaOptions {
  kind: string;
  audioOnly: boolean;
  rtc: CallRtcGrant;
  reporter?: CallReporter;
  onState: (state: CallMediaState) => void;
  now?: () => number;
  /** Runs fn every ms; returns a stop function (injectable for tests). */
  every?: (fn: () => void, ms: number) => () => void;
  createPeerConnection?: (config: { iceServers: unknown[] }) => ProbePeerConnection;
  deadlineMs?: number;
}

export interface CallMediaSession {
  /** An error from room.connect (LiveKitRoom onError). */
  connectError(error: unknown): void;
  stop(): void;
  /** Runs one supervision step now (the timer calls it every second). */
  tick(): Promise<void>;
}

const TICK_MS = 1_000;
const DECODE_WATCH_MS = 120_000;
const JOIN_SAMPLE_AFTER_MS = 20_000;

function each<T>(map: Map<string, T> | undefined): T[] {
  return map ? [...map.values()] : [];
}

export function startCallMedia(room: MediaRoomLike, options: CallMediaOptions): CallMediaSession {
  const now = options.now ?? (() => Date.now());
  const every =
    options.every ??
    ((fn: () => void, ms: number) => {
      const id = setInterval(fn, ms);
      return () => clearInterval(id);
    });
  const deadline = options.deadlineMs ?? CALL_MEDIA_DEADLINE_MS;
  const start = now();
  const timer = createJoinTimer(now);
  const state: CallMediaState = { connected: false, remoteMedia: false, reconnecting: false, failure: "", notice: "" };
  let stopped = false;
  let failing = false;
  let micPublished = false;
  let cameraRequested = false;
  let cameraNotice = "";
  let connectedAt = 0;
  let quality: CallConnectionQuality = "unknown";
  let cap: RemoteVideoCap = "high";
  let capApplied = false;
  let audioDecoded = false;
  let videoDecoded = false;
  let joinSent = false;
  let lastSample = 0;
  let counters: StatsCounters | undefined;
  let sampling = false;

  const emit = () => {
    if (!stopped) options.onState({ ...state, notice: state.failure ? "" : remoteVideoNotice(cap) || cameraNotice });
  };
  const remotePublications = () => each(room.remoteParticipants).flatMap((p) => each(p.trackPublications));
  const applyCap = (publication: MediaPublicationLike) => {
    if (!capApplied || publication.kind !== "video") return;
    if (cap === "off") {
      publication.setEnabled?.(false);
      return;
    }
    publication.setEnabled?.(true);
    publication.setVideoQuality?.(CALL_VIDEO_QUALITY[cap]);
  };

  const listeners: [string, (...args: any[]) => void][] = [
    [CALL_ROOM_EVENTS.SignalConnected, () => timer.mark("signaling")],
    [
      CALL_ROOM_EVENTS.Connected,
      () => {
        if (state.failure) return;
        state.connected = true;
        connectedAt = now();
        timer.mark("signaling");
        emit();
      },
    ],
    [
      CALL_ROOM_EVENTS.LocalTrackPublished,
      (publication: MediaPublicationLike) => {
        if (publication?.source === "microphone") micPublished = true;
        timer.mark("mediaActive");
      },
    ],
    [CALL_ROOM_EVENTS.TrackPublished, (publication: MediaPublicationLike) => applyCap(publication)],
    [
      CALL_ROOM_EVENTS.TrackSubscribed,
      (_track: unknown, publication: MediaPublicationLike) => {
        if (publication) applyCap(publication);
        if (!state.remoteMedia) {
          state.remoteMedia = true;
          emit();
        }
      },
    ],
    [
      CALL_ROOM_EVENTS.ConnectionQualityChanged,
      (value: unknown, participant: unknown) => {
        if (participant && participant !== room.localParticipant) return;
        quality = connectionQuality(value);
        const next = nextRemoteVideoCap(cap, quality);
        if (next === cap) return;
        cap = next;
        capApplied = true;
        for (const publication of remotePublications()) applyCap(publication);
        emit();
      },
    ],
    [
      CALL_ROOM_EVENTS.Reconnecting,
      () => {
        state.reconnecting = true;
        emit();
      },
    ],
    [
      CALL_ROOM_EVENTS.Reconnected,
      () => {
        state.reconnecting = false;
        emit();
      },
    ],
  ];
  for (const [event, listener] of listeners) room.on(event, listener);

  async function fail(connectError: boolean) {
    if (failing || state.connected || stopped) return;
    failing = true;
    const probe = await probeIceRoutes(options.rtc, options.createPeerConnection as never);
    const message =
      connectivityFailureMessage({
        connectError,
        connected: false,
        elapsedMs: now() - start,
        relayOffered: hasRelay(options.rtc),
        probe,
      }) || connectivityFailureMessage({ connectError: true, connected: false, elapsedMs: 0, relayOffered: hasRelay(options.rtc), probe });
    if (stopped || state.connected) return;
    state.failure = message;
    void options.reporter?.report("left", "connectivity_failed");
    emit();
  }

  async function collect() {
    const tracks: StatsTrack[] = [
      ...remotePublications().map((p) => p.track),
      ...each(room.localParticipant?.trackPublications).map((p) => p.track),
    ].filter((t): t is StatsTrack => !!t && typeof t.getRTCStatsReport === "function");
    const reports = await Promise.all(tracks.map((t) => t.getRTCStatsReport!().catch(() => undefined)));
    return summarizeStats(reports, counters, now());
  }

  async function tick() {
    if (stopped) return;
    const elapsed = now() - start;
    if (
      shouldPublishCamera({
        kind: options.kind,
        audioOnly: options.audioOnly,
        microphonePublished: micPublished,
        elapsedMs: elapsed,
        alreadyRequested: cameraRequested,
      }) &&
      room.localParticipant?.setCameraEnabled
    ) {
      cameraRequested = true;
      room.localParticipant.setCameraEnabled(true).catch(() => {
        cameraNotice = "Your camera could not start, so you are in the call with audio only.";
        emit();
      });
    }
    if (!state.connected) {
      if (!state.failure && elapsed >= deadline) await fail(false);
      return;
    }
    if (state.failure || sampling) return;
    const watching = (!audioDecoded || (options.kind === "video" && !videoDecoded)) && elapsed < DECODE_WATCH_MS;
    const sinceConnected = now() - connectedAt;
    const joinDue = !joinSent && (!watching || sinceConnected >= JOIN_SAMPLE_AFTER_MS);
    const intervalDue = joinSent && now() - lastSample >= CALL_STATS_INTERVAL_MS;
    if (!watching && !joinDue && !intervalDue) return;
    sampling = true;
    try {
      const summary = await collect();
      if (stopped) return;
      if (summary.audioDecoded && !audioDecoded) {
        audioDecoded = true;
        timer.mark("firstAudio");
        void options.reporter?.report("first_audio_decoded");
      }
      if (summary.videoDecoded && !videoDecoded) {
        videoDecoded = true;
        timer.mark("firstVideo");
        void options.reporter?.report("first_video_decoded");
      }
      if ((summary.audioDecoded || summary.videoDecoded) && !state.remoteMedia) {
        state.remoteMedia = true;
        emit();
      }
      const stillWatching = (!audioDecoded || (options.kind === "video" && !videoDecoded)) && elapsed < DECODE_WATCH_MS;
      const sendJoin = !joinSent && (sinceConnected >= JOIN_SAMPLE_AFTER_MS || !stillWatching);
      if (sendJoin || intervalDue) {
        joinSent = true;
        lastSample = now();
        counters = summary.counters;
        void options.reporter?.report("stats", "", {
          stats: {
            kind: sendJoin ? "join" : "interval",
            ...summary.sample,
            quality,
            ...(sendJoin ? timer.durations() : {}),
          },
        });
      } else if (!counters) {
        counters = summary.counters;
      }
    } finally {
      sampling = false;
    }
  }

  const stopTimer = every(() => void tick(), Math.min(TICK_MS, CALL_DECODE_POLL_MS));
  return {
    connectError(error) {
      if (isConnectivityError(error)) void fail(true);
    },
    stop() {
      stopped = true;
      stopTimer();
      for (const [event, listener] of listeners) room.off(event, listener);
    },
    tick,
  };
}
