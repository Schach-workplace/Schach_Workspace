// M8-T03.2: how a call ended for this person. One word, whoever noticed the end first: this phone, the
// server or the media server.
import type { CallPhase } from "../../../../../shared/communication/callLifecycle";
import { CALL_DISCONNECT_REASON, type CallReconnectEnd } from "../../../../../shared/communication/callReconnect";

export type CallEnding =
  | "ended_by_me"
  | "ended_by_them"
  | "no_answer"
  | "declined"
  | "busy"
  | "cut"
  | "could_not_connect"
  | "removed"
  | "moved"
  | "access_ended"
  /** Only that it is over: Call ended. */
  | "ended";

/** Every end reason the server writes (finishCall in backend/platform). */
const SERVER_REASONS: Readonly<Record<string, CallEnding>> = {
  ring_timeout: "no_answer",
  busy: "busy",
  declined: "declined",
  // Answered, but no sound came within 30 seconds.
  connect_timeout: "could_not_connect",
  connectivity_failed: "could_not_connect",
  caller_cancelled: "ended_by_them",
  caller_left: "ended_by_them",
  participant_hung_up: "ended_by_them",
  ended_for_everyone: "ended_by_them",
  last_leave: "ended_by_them",
  voice_room_closed: "ended_by_them",
  // Nobody was connected any more.
  empty_after_grace: "cut",
};

/** Rows of an older server have a phase and no reason. */
const PHASES: Partial<Record<CallPhase, CallEnding>> = {
  missed: "no_answer",
  declined: "declined",
  cancelled: "ended_by_them",
  failed: "could_not_connect",
};

export interface CallEndFacts {
  /** This person pressed Leave, Cancel or End. */
  byMe?: boolean;
  /** This person started the call. */
  startedByMe?: boolean;
  phase?: string;
  /** endReason of the call on the server. */
  endReason?: string;
  /** The reason the media server gave when it closed the connection (DisconnectReason). */
  disconnect?: number;
  /** How the try to come back ended. */
  reconnect?: CallReconnectEnd | null;
}

export function callEnding({ byMe, startedByMe, phase, endReason, disconnect, reconnect }: CallEndFacts): CallEnding {
  if (reconnect === "handed_off" || disconnect === CALL_DISCONNECT_REASON.DUPLICATE_IDENTITY) return "moved";
  if (byMe) return "ended_by_me";
  if (disconnect === CALL_DISCONNECT_REASON.PARTICIPANT_REMOVED) return "removed";
  if (reconnect === "denied") return "access_ended";
  if (endReason) {
    // The caller did not press anything: the connection of this phone was lost while it rang.
    if (startedByMe && endReason === "caller_left") return "cut";
    return Object.hasOwn(SERVER_REASONS, endReason) ? SERVER_REASONS[endReason] : "ended";
  }
  const byPhase = PHASES[phase as CallPhase];
  if (byPhase) return byPhase;
  if (reconnect === "expired") return "cut";
  if (phase === "ended" || reconnect === "ended") return "ended";
  switch (disconnect) {
    case CALL_DISCONNECT_REASON.JOIN_FAILURE:
      return "could_not_connect";
    case CALL_DISCONNECT_REASON.SERVER_SHUTDOWN:
    case CALL_DISCONNECT_REASON.STATE_MISMATCH:
    case CALL_DISCONNECT_REASON.SIGNAL_CLOSE:
    case CALL_DISCONNECT_REASON.CONNECTION_TIMEOUT:
    case CALL_DISCONNECT_REASON.MEDIA_FAILURE:
      return "cut";
    default:
      return "ended";
  }
}
