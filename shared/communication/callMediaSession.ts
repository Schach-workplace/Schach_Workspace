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
  /** Remote publications: whether this device receives the track. */
  isSubscribed?: boolean;
  track?: StatsTrack | null;
  setEnabled?: (enabled: boolean) => void;
  setVideoQuality?: (quality: number) => void;
}
interface ParticipantLike {
  trackPublications?: Map<string, MediaPublicationLike>;
}
interface LinkLike {
  /** RTCPeerConnectionState. */
  getConnectionState(): string;
}
export interface MediaRoomLike {
  /** livekit-client ConnectionState ("connected", "reconnecting", ...). */
  state?: string;
  /** The peer connections; gone while LiveKit builds new ones. */
  engine?: { pcManager?: { publisher?: LinkLike; subscriber?: LinkLike } };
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
  /** T041.02: the remote video cap in force, for the stage's degraded mode. */
  videoCap?: RemoteVideoCap;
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
/**
 * How long a peer connection may be down before the call says "reconnecting".
 * WebRTC itself waits some seconds before it calls a link disconnected, so
 * this only leaves out a gap that heals at once (Wi-Fi to mobile data).
 */
export const CALL_LINK_LOST_MS = 1_000;
const DECODE_WATCH_MS = 120_000;
const JOIN_SAMPLE_AFTER_MS = 20_000;
/** A camera that could not start is tried once more after this wait. */
export const CALL_CAMERA_RETRY_MS = 2_000;
/**
 * Decode is polled every CALL_DECODE_POLL_MS for this long after the media
 * transport connects, so first-frame times read "decoded by t" with 1 s
 * resolution where joins are measured (L029-COMPAT: within 5 s; E014).
 */
export const CALL_DECODE_STEADY_MS = 15_000;
/** After the steady window, decode polls back off, doubling up to this. */
export const CALL_DECODE_POLL_MAX_MS = 4_000;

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
  let cameraAttempts = 0;
  let cameraRetryAt = 0;
  let cameraNotice = "";
  // The audio-first fallback wait starts at the signal connection.
  let signalAt: number | undefined;
  let connectedAt = 0;
  let decodePollAt = 0;
  let decodeDelay = CALL_DECODE_POLL_MS;
  let quality: CallConnectionQuality = "unknown";
  let cap: RemoteVideoCap = "high";
  let capApplied = false;
  let audioDecoded = false;
  let videoDecoded = false;
  let joinSent = false;
  let lastSample = 0;
  let counters: StatsCounters | undefined;
  let sampling = false;
  let roomReconnecting = false;
  let linkLostAt: number | undefined;

  const emit = () => {
    if (!stopped) options.onState({ ...state, videoCap: cap, notice: state.failure ? "" : remoteVideoNotice(cap) || cameraNotice });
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

  const updateReconnecting = () => {
    const next = roomReconnecting || (linkLostAt !== undefined && now() - linkLostAt >= CALL_LINK_LOST_MS);
    if (next === state.reconnecting) return;
    state.reconnecting = next;
    emit();
  };
  /**
   * LiveKit reports "reconnecting" only when its first quiet attempt has
   * failed, up to half a minute after the network went. The peer connections
   * know it much earlier, so they decide what the person is told.
   */
  const watchLink = () => {
    if (!state.connected) return;
    const { publisher, subscriber } = room.engine?.pcManager ?? {};
    const links = [publisher, subscriber].filter((link) => !!link).map((link) => link.getConnectionState());
    if (links.some((link) => link === "disconnected" || link === "failed")) linkLostAt ??= now();
    // "new" is a side that is not in use. A new attempt ("connecting") is not a connection yet.
    else if (links.includes("connected") && links.every((link) => link === "connected" || link === "new")) linkLostAt = undefined;
    updateReconnecting();
  };

  const signaled = () => {
    signalAt ??= now();
    timer.mark("signaling");
  };
  const markConnected = () => {
    state.connected = true;
    connectedAt = decodePollAt = now();
    signaled();
  };

  const listeners: [string, (...args: any[]) => void][] = [
    [CALL_ROOM_EVENTS.SignalConnected, signaled],
    [
      CALL_ROOM_EVENTS.Connected,
      () => {
        if (state.failure) return;
        // Also after LiveKit gave up and the call joined again: then no "reconnected" comes
        roomReconnecting = state.reconnecting = false;
        linkLostAt = undefined;
        markConnected();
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
        roomReconnecting = true;
        updateReconnecting();
      },
    ],
    [
      CALL_ROOM_EVENTS.Reconnected,
      () => {
        roomReconnecting = false;
        linkLostAt = undefined;
        updateReconnecting();
      },
    ],
  ];
  for (const [event, listener] of listeners) room.on(event, listener);

  // Mounted again on a room that is already up (React remount, hot
  // reload): take over its state instead of waiting for events that
  // already happened and then reporting a false connectivity failure.
  if (room.state === "connected" || room.state === "reconnecting") {
    markConnected();
    roomReconnecting = state.reconnecting = room.state === "reconnecting";
    const local = each(room.localParticipant?.trackPublications);
    micPublished = local.some((p) => p.source === "microphone");
    cameraRequested = local.some((p) => p.source === "camera");
    if (micPublished) timer.mark("mediaActive");
    state.remoteMedia = remotePublications().some((p) => p.isSubscribed === true);
    emit();
  }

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

  /** getStats over every track, or (decode watch) only remote tracks of the given kinds. */
  async function collect(kinds?: string[]) {
    const publications = kinds
      ? remotePublications().filter((p) => kinds.includes(p.kind ?? ""))
      : [...remotePublications(), ...each(room.localParticipant?.trackPublications)];
    const tracks: StatsTrack[] = publications
      .map((p) => p.track)
      .filter((t): t is StatsTrack => !!t && typeof t.getRTCStatsReport === "function");
    const reports = await Promise.all(tracks.map((t) => t.getRTCStatsReport!().catch(() => undefined)));
    return summarizeStats(reports, counters, now());
  }

  async function tick() {
    if (stopped) return;
    watchLink();
    const elapsed = now() - start;
    if (
      shouldPublishCamera({
        kind: options.kind,
        audioOnly: options.audioOnly,
        microphonePublished: micPublished,
        elapsedMs: signalAt === undefined ? 0 : now() - signalAt,
        alreadyRequested: cameraRequested || now() < cameraRetryAt,
      }) &&
      room.localParticipant?.setCameraEnabled
    ) {
      cameraRequested = true;
      cameraAttempts++;
      room.localParticipant.setCameraEnabled(true).catch(() => {
        if (stopped) return;
        if (cameraAttempts < 2) {
          // Often a camera still held by another app or tab: try once more.
          cameraRequested = false;
          cameraRetryAt = now() + CALL_CAMERA_RETRY_MS;
          return;
        }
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
    const decodeDue = watching && now() >= decodePollAt;
    if (!decodeDue && !joinDue && !intervalDue) return;
    // A decode-only poll reads just the remote tracks not decoded yet, and
    // backs off after the steady window; a stats sample reads every track.
    const full = joinDue || intervalDue;
    if (decodeDue) {
      if (sinceConnected < CALL_DECODE_STEADY_MS) {
        decodePollAt = now() + CALL_DECODE_POLL_MS;
      } else {
        decodeDelay = Math.min(decodeDelay * 2, CALL_DECODE_POLL_MAX_MS);
        decodePollAt = now() + decodeDelay;
      }
    }
    sampling = true;
    try {
      const summary = await collect(
        full ? undefined : [...(audioDecoded ? [] : ["audio"]), ...(videoDecoded || options.kind !== "video" ? [] : ["video"])],
      );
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
      const sendJoin = full && !joinSent;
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

/** What a client's media monitor component passes through (web and native). */
export type CallMediaMonitorProps = Pick<CallMediaOptions, "kind" | "audioOnly" | "rtc" | "reporter" | "onState"> & {
  control: { current?: CallMediaSession };
};

/**
 * Starts the media session for a room and points `control` at it (for
 * LiveKitRoom's onError); returns the effect cleanup. The web and native
 * monitors are this plus their room hook and peer connection factory.
 */
export function mountCallMedia(
  room: unknown,
  { control, ...options }: CallMediaMonitorProps,
  createPeerConnection?: CallMediaOptions["createPeerConnection"],
): () => void {
  const session = startCallMedia(room as MediaRoomLike, { ...options, createPeerConnection });
  control.current = session;
  return () => {
    session.stop();
    if (control.current === session) control.current = undefined;
  };
}
