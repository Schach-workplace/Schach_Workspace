// Canonical call lifecycle on the client (Connect 2.0 T028). The backend
// state machine (backend/platform/call_lifecycle.go) is authoritative; this
// module only reads its phases and sends sequenced participant reports.

import type { CallStatsSample } from "./callMedia";

export type CallPhase =
  | "ringing"
  | "connecting"
  | "active"
  | "reconnecting"
  | "ended"
  | "missed"
  | "cancelled"
  | "declined"
  | "failed";

export const TERMINAL_CALL_PHASES: readonly CallPhase[] = ["ended", "missed", "cancelled", "declined", "failed"];

export type ParticipantReportEvent =
  | "signaling"
  | "media_active"
  | "first_audio"
  | "first_video"
  | "reconnecting"
  | "left"
  // T029.04: decoded first frames (once each) and bounded stats samples.
  | "first_audio_decoded"
  | "first_video_decoded"
  | "stats";

export type ParticipantReportReason =
  | ""
  | "user_left"
  | "disconnected"
  | "network_lost"
  | "app_closed"
  | "error"
  | "permission_denied"
  | "call_ended"
  /** media_active of a device that publishes and receives nothing yet. */
  | "listen_only"
  // T029: no direct or relay media route could be established.
  | "connectivity_failed";

/** Error codes meaning this device can no longer act on the call. */
export const CALL_GONE_CODES: readonly string[] = [
  "answered_elsewhere",
  "call_ended",
  "call_expired",
  "stale_reservation",
  // T033: the reservation moved to another device, or its reconnect grace ran out.
  "handed_off",
  "reconnect_expired",
];

export interface CallLifecycleFields {
  state: string;
  phase?: string;
  answeredAt?: string | null;
}

/**
 * The canonical phase of a call row. Rows written before T028 carry no
 * phase: it is derived from the legacy state, as the server does.
 */
export function callPhase(call: CallLifecycleFields): CallPhase {
  if (call.phase) return call.phase as CallPhase;
  if (call.state === "missed") return "missed";
  if (call.state === "ended" || call.state === "declined") return "ended";
  return call.answeredAt ? "connecting" : "ringing";
}

export function isTerminalCallPhase(phase: string | undefined): boolean {
  return !!phase && (TERMINAL_CALL_PHASES as readonly string[]).includes(phase);
}

/** The per-user answer reservation a device holds (from /answer or /token). */
export interface CallReservation {
  deviceId: string;
  reservationId: string;
}

export interface CallReportBody extends CallReservation {
  seq: number;
  event: ParticipantReportEvent;
  reason: ParticipantReportReason;
  /** T029.04: only with event "stats". */
  stats?: CallStatsSample;
}

/** Transport hints for one report (web: fetch keepalive on tab close). */
export interface CallReportOptions {
  keepalive?: boolean;
}

/** Observations reported at most once per reservation. */
const ONCE_EVENTS: readonly ParticipantReportEvent[] = [
  "first_audio",
  "first_video",
  "first_audio_decoded",
  "first_video_decoded",
];

export interface CallReporter {
  /**
   * Queues one report. With `immediate`, the report is sent at once with
   * `keepalive` instead of after the reports before it (the page is going
   * away); it still takes the next sequence number. `stats` carries the
   * sample of a "stats" report (T029.04); a stats report never sets `state`.
   */
  report(
    event: ParticipantReportEvent,
    reason?: ParticipantReportReason,
    options?: { immediate?: boolean; stats?: CallStatsSample },
  ): Promise<void>;
  /** Stops reporting without sending anything (the call already ended). */
  stop(): void;
  /** True once the device left or the server said the device lost the call. */
  readonly closed: boolean;
  /** The last state event sent (not first frames), if any. */
  readonly state: ParticipantReportEvent | undefined;
}

export type CallReportSend = (body: CallReportBody, options: CallReportOptions) => Promise<unknown>;

/**
 * Sequenced, de-duplicated participant reports for one reservation. Reports
 * are sent one at a time in order with increasing sequence numbers, so the
 * server can drop duplicates and stale reports. A repeated state, a second
 * first-frame and anything after "left" are not sent. Delivery is
 * best-effort: a failed report is not retried (the gateway and the provider
 * observe signaling, and the server reconciles occupancy), except that a
 * gone answer (`isGone`) closes the reporter.
 */
export function createCallReporter(
  reservation: CallReservation,
  send: CallReportSend,
  isGone: (error: unknown) => boolean = () => false,
): CallReporter {
  let seq = 0;
  let closed = false;
  let state: ParticipantReportEvent | undefined;
  let stateReason: ParticipantReportReason = "";
  const firsts = new Set<ParticipantReportEvent>();
  let chain: Promise<void> = Promise.resolve();
  const deliver = async (body: CallReportBody, options: CallReportOptions) => {
    try {
      await send(body, options);
    } catch (error) {
      if (isGone(error)) closed = true;
    }
  };
  const reporter: CallReporter = {
    get closed() {
      return closed;
    },
    get state() {
      return state;
    },
    stop() {
      closed = true;
    },
    report(event, reason = "", options = {}) {
      if (closed) return chain;
      const { stats } = options;
      if (event === "stats") {
        if (!stats) return chain;
      } else if (ONCE_EVENTS.includes(event)) {
        if (firsts.has(event)) return chain;
        firsts.add(event);
      } else if (event === state && !(event === "media_active" && stateReason === "listen_only" && reason !== "listen_only")) {
        // Repeats are dropped; a listen-only device that now has real media
        // reports media_active again, so the server can tell them apart.
        return chain;
      } else {
        state = event;
        stateReason = reason;
      }
      if (event === "left") closed = true;
      const body: CallReportBody = { ...reservation, seq: ++seq, event, reason };
      if (event === "stats") body.stats = stats;
      if (options.immediate) return deliver(body, { keepalive: true });
      chain = chain.then(() => deliver(body, {}));
      return chain;
    },
  };
  return reporter;
}

/** What a client connection carries about this device's reservation. */
export interface CallConnectionReservation {
  call: { id: string };
  deviceId?: string;
  participant?: { reservationId?: string };
}

/**
 * The reporter for a connection, or undefined when the connection has no
 * reservation (an older server) or the client cannot send reports.
 */
export function callReporterForConnection(
  connection: CallConnectionReservation | null | undefined,
  send: ((callId: string, body: CallReportBody, options: CallReportOptions) => Promise<unknown>) | undefined,
  isGone: (error: unknown) => boolean,
): CallReporter | undefined {
  const reservationId = connection?.participant?.reservationId;
  if (!connection || !send || !connection.deviceId || !reservationId) return undefined;
  const callId = connection.call.id;
  return createCallReporter(
    { deviceId: connection.deviceId, reservationId },
    (body, options) => send(callId, body, options),
    isGone,
  );
}

/** The LiveKit room event names the lifecycle listens to (RoomEvent values). */
export const CALL_ROOM_EVENTS = {
  connected: "connected",
  localTrackPublished: "localTrackPublished",
  trackSubscribed: "trackSubscribed",
  /** The first quiet repair of the link; "reconnecting" comes only when it failed. */
  signalReconnecting: "signalReconnecting",
  reconnecting: "reconnecting",
  reconnected: "reconnected",
} as const;

/** The part of a LiveKit Room the lifecycle needs (web and React Native). */
export interface CallLifecycleRoom {
  on(event: string, listener: (...args: any[]) => void): unknown;
  off(event: string, listener: (...args: any[]) => void): unknown;
  state?: string;
}

/**
 * A device that publishes nothing (listen-only, microphone denied) still
 * takes part once connected: after this delay without any media report it
 * reports media_active with reason listen_only (real media later reports
 * media_active again without it), so the call can become active and the reservation is
 * not taken over while the person listens.
 */
export const LISTEN_ONLY_MEDIA_MS = 3000;

/**
 * Wires one LiveKit room to the reporter (shared by web and mobile): local
 * media published, any remote track subscribed (receiving is taking part),
 * the first remote audio and video track, reconnects, and the listen-only
 * fallback after connecting. Signaling is not reported here; the server sees
 * it at the transport gateway. Returns the function that unbinds.
 */
export function bindCallLifecycleRoom(
  room: CallLifecycleRoom,
  reporter: CallReporter,
  listenOnlyMs = LISTEN_ONLY_MEDIA_MS,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Whether the device's media is still listen-only (no track published or
  // received yet), so a reconnect re-reports the same kind of media.
  let listenOnly = false;
  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const connected = () => {
    clear();
    timer = setTimeout(() => {
      timer = undefined;
      // "reconnecting": a renewed connection (T033) of a device that sends and
      // receives nothing (muted, listen-only) is back too; without a report
      // the server would end its participation.
      if (reporter.state === undefined || reporter.state === "signaling" || reporter.state === "reconnecting") {
        listenOnly = true;
        void reporter.report("media_active", "listen_only");
      }
    }, listenOnlyMs);
  };
  const published = () => {
    listenOnly = false;
    void reporter.report("media_active");
  };
  const subscribed = (track: { kind?: string } | undefined) => {
    listenOnly = false;
    void reporter.report("media_active");
    if (track?.kind === "audio") void reporter.report("first_audio");
    else if (track?.kind === "video") void reporter.report("first_video");
  };
  // Also for a repair that LiveKit does by itself: the server saw the device
  // leave and ends its call unless the media is reported again, and a report
  // that repeats the last one is not sent.
  const reconnecting = () => {
    clear();
    void reporter.report("reconnecting", "network_lost");
  };
  const reconnected = () => void reporter.report("media_active", listenOnly ? "listen_only" : "");
  const listeners: [string, (...args: any[]) => void][] = [
    [CALL_ROOM_EVENTS.connected, connected],
    [CALL_ROOM_EVENTS.localTrackPublished, published],
    [CALL_ROOM_EVENTS.trackSubscribed, subscribed],
    [CALL_ROOM_EVENTS.signalReconnecting, reconnecting],
    [CALL_ROOM_EVENTS.reconnecting, reconnecting],
    [CALL_ROOM_EVENTS.reconnected, reconnected],
  ];
  for (const [event, listener] of listeners) room.on(event, listener);
  if (room.state === "connected") connected();
  return () => {
    clear();
    for (const [event, listener] of listeners) room.off(event, listener);
  };
}

/**
 * Reports a leave when a call view goes away without the person leaving
 * (company switch, sign-out, navigation): unmount is deferred one tick so a
 * remount with the same reporter (React StrictMode) is not a leave.
 */
export function createCallReporterLifetime() {
  let current: CallReporter | undefined;
  return {
    mount(reporter: CallReporter | undefined) {
      current = reporter;
    },
    unmount(reporter: CallReporter | undefined) {
      current = undefined;
      setTimeout(() => {
        if (current !== reporter) void reporter?.report("left", "app_closed");
      }, 0);
    },
  };
}
