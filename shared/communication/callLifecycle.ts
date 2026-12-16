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

/** Observations reported at most once per reservation. */
const ONCE_EVENTS: readonly ParticipantReportEvent[] = [
  "first_audio",
  "first_video",
  "first_audio_decoded",
  "first_video_decoded",
];

export interface CallReporter {
  /**
   * Queues one report. `stats` carries the sample of a "stats" report
   * (T029.04); the options object is shared with T028's transport hints.
   */
  report(
    event: ParticipantReportEvent,
    reason?: ParticipantReportReason,
    options?: { stats?: CallStatsSample },
  ): Promise<void>;
  /** Stops reporting without sending anything (the call already ended). */
  stop(): void;
  /** True once the device left or the server said the device lost the call. */
  readonly closed: boolean;
}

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
  send: (body: CallReportBody) => Promise<unknown>,
  isGone: (error: unknown) => boolean = () => false,
): CallReporter {
  let seq = 0;
  let closed = false;
  let state: ParticipantReportEvent | undefined;
  const firsts = new Set<ParticipantReportEvent>();
  let chain: Promise<void> = Promise.resolve();
  const reporter: CallReporter = {
    get closed() {
      return closed;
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
      } else if (event === state) {
        return chain;
      } else {
        state = event;
      }
      if (event === "left") closed = true;
      const body: CallReportBody = { ...reservation, seq: ++seq, event, reason };
      if (event === "stats") body.stats = stats;
      chain = chain.then(async () => {
        try {
          await send(body);
        } catch (error) {
          if (isGone(error)) closed = true;
        }
      });
      return chain;
    },
  };
  return reporter;
}
