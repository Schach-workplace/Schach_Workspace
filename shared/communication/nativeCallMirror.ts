// Connect 2.0 T030: the client-side mirror of a native (OS) call surface.
//
// The backend call lifecycle (T028, backend/platform/call_lifecycle.go) is the
// single source of truth. A native call surface (Android Telecom today; the
// same rules fit an iOS CallKit bridge) only mirrors it: a push makes the
// phone ring provisionally, the invitation is re-validated with the server
// (the incoming list and GET /calls/{call}) before what it shows is
// authoritative, an answer always goes through T028's per-user reservation,
// and a call that was answered elsewhere, cancelled, declined, missed or
// ended is dismissed. Nothing here decides a call transition.

import { CALL_GONE_CODES, callPhase, isTerminalCallPhase, type CallLifecycleFields } from "./callLifecycle";

/** What the native surface shows for one call. */
export type NativeCallState =
  /** Ringing from a push; not yet confirmed by the server. */
  | "provisional"
  /** Ringing, confirmed by the server for this person. */
  | "ringing"
  /** The person answered on this device; the reservation is being taken. */
  | "answering"
  /** This device holds the reservation and the call is connected. */
  | "active";

/** Why the native surface stops showing a call (a closed vocabulary). */
export type NativeDismissReason =
  | "answered_elsewhere"
  | "cancelled"
  | "declined"
  | "missed"
  | "ended"
  | "unavailable"
  | "expired"
  | "failed"
  | "signed_out";

export const NATIVE_DISMISS_REASONS: readonly NativeDismissReason[] = [
  "answered_elsewhere",
  "cancelled",
  "declined",
  "missed",
  "ended",
  "unavailable",
  "expired",
  "failed",
  "signed_out",
];

/** A native call invitation push (FCM data message, T030). Ids only. */
export interface NativeCallInvite {
  type: "call_invite";
  eventId: string;
  companyId: string;
  callId: string;
  kind: "audio" | "video";
  /** Unix milliseconds: the end of the ring window. */
  expiresAt: number;
}

/** A ring stop push: the person's invitation stopped ringing. */
export interface NativeCallCancel {
  type: "call_cancel";
  companyId: string;
  callId: string;
  reason: NativeDismissReason;
}

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const INVITE_KEYS = ["callId", "companyId", "eventId", "expiresAt", "kind", "type", "v"];
const CANCEL_KEYS = ["callId", "companyId", "reason", "type", "v"];
const SERVER_CANCEL_REASONS: readonly NativeDismissReason[] = [
  "answered_elsewhere",
  "cancelled",
  "declined",
  "missed",
  "ended",
  "unavailable",
];

function exactKeys(data: Record<string, unknown>, keys: string[]) {
  const own = Object.keys(data).sort();
  return own.length === keys.length && own.every((k, i) => k === keys[i]);
}

/**
 * Parses a native call push. Anything that is not exactly a version 1
 * invitation or ring stop (unknown or missing keys, malformed ids, an
 * unknown kind or reason) is rejected: the push is then ignored, never shown.
 */
export function parseNativeCallPush(data: unknown): NativeCallInvite | NativeCallCancel | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.v !== "1" || typeof d.companyId !== "string" || !ID.test(d.companyId) || typeof d.callId !== "string" || !ID.test(d.callId))
    return null;
  if (d.type === "call_invite" && exactKeys(d, INVITE_KEYS)) {
    if (typeof d.eventId !== "string" || !ID.test(d.eventId)) return null;
    if (d.kind !== "audio" && d.kind !== "video") return null;
    if (typeof d.expiresAt !== "string" || !/^\d{1,15}$/.test(d.expiresAt)) return null;
    return { type: "call_invite", eventId: d.eventId, companyId: d.companyId, callId: d.callId, kind: d.kind, expiresAt: Number(d.expiresAt) };
  }
  if (d.type === "call_cancel" && exactKeys(d, CANCEL_KEYS)) {
    if (typeof d.reason !== "string" || !(SERVER_CANCEL_REASONS as readonly string[]).includes(d.reason)) return null;
    return { type: "call_cancel", companyId: d.companyId, callId: d.callId, reason: d.reason as NativeDismissReason };
  }
  return null;
}

/** One row of GET /calls/incoming (T028 invitation state). */
export interface IncomingInvitation {
  id: string;
  kind: string;
  callerName: string;
  conversationName?: string;
}

/** GET /calls/{call} (T028): the canonical call and its participants. */
export interface CallStateView {
  call: CallLifecycleFields & { id: string; kind?: string };
  participants: Array<{ userId: string; state: string; deviceId?: string }>;
}

/** What the native surface does after a server check. */
export type NativeCallDecision =
  | { type: "ring"; display: { callerName: string; conversationName?: string; kind: "audio" | "video" } }
  | { type: "dismiss"; reason: NativeDismissReason }
  /** This device holds the person's reservation: keep it as answering/active. */
  | { type: "answered_here" }
  /** The server could not be reached: keep the provisional ring, check again. */
  | { type: "retry" };

const LIVE_PARTICIPANT = ["accepted", "admitted", "connecting", "media_active", "reconnecting"];

/** Maps a terminal T028 phase to the dismiss reason. */
export function dismissReasonForPhase(phase: string): NativeDismissReason {
  switch (phase) {
    case "missed":
      return "missed";
    case "cancelled":
      return "cancelled";
    case "declined":
      return "declined";
    default:
      return "ended";
  }
}

/**
 * Decides what the native surface shows for a call after reading the
 * server. `incoming` is the person's incoming list (null when it could not
 * be read); `state` is GET /calls/{call} ("gone" for 404/410, null when it
 * could not be read or was not needed). The incoming list is authoritative
 * for ringing; the call state explains why a call is no longer listed.
 */
export function decideNativeInvitation(input: {
  callId: string;
  userId: string;
  deviceId: string;
  incoming: IncomingInvitation[] | null;
  state: CallStateView | "gone" | null;
  now: number;
  expiresAt?: number;
}): NativeCallDecision {
  const { callId, userId, deviceId, incoming, state } = input;
  if (state === "gone") return { type: "dismiss", reason: "unavailable" };
  if (state) {
    const phase = callPhase(state.call);
    if (isTerminalCallPhase(phase)) return { type: "dismiss", reason: dismissReasonForPhase(phase) };
    const mine = state.participants.find((p) => p.userId === userId);
    if (mine && LIVE_PARTICIPANT.includes(mine.state))
      return mine.deviceId === deviceId ? { type: "answered_here" } : { type: "dismiss", reason: "answered_elsewhere" };
    if (mine?.state === "declined") return { type: "dismiss", reason: "declined" };
    if (mine?.state === "missed") return { type: "dismiss", reason: "missed" };
    if (mine && (mine.state === "left" || mine.state === "kicked")) return { type: "dismiss", reason: "ended" };
  }
  if (incoming) {
    const listed = incoming.find((c) => c.id === callId);
    if (listed)
      return {
        type: "ring",
        display: {
          callerName: listed.callerName || "Workspace",
          ...(listed.conversationName ? { conversationName: listed.conversationName } : {}),
          kind: listed.kind === "video" ? "video" : "audio",
        },
      };
    // Not listed and nothing above explains it: the ring window ended or the
    // person may no longer take part (removed, banned, left, announcement).
    if (state) return { type: "dismiss", reason: input.expiresAt !== undefined && input.now >= input.expiresAt ? "missed" : "unavailable" };
    return { type: "retry" };
  }
  if (input.expiresAt !== undefined && input.now >= input.expiresAt) return { type: "dismiss", reason: "expired" };
  return { type: "retry" };
}

/** Maps an error of /answer (T028) to a dismiss reason, if it means "gone". */
export function dismissReasonForAnswerError(error: unknown): NativeDismissReason | undefined {
  const { code, status } = (error ?? {}) as { code?: unknown; status?: unknown };
  if (code === "answered_elsewhere") return "answered_elsewhere";
  if (code === "call_expired") return "missed";
  if (code === "call_ended") return "ended";
  if ((typeof code === "string" && CALL_GONE_CODES.includes(code)) || status === 404 || status === 410) return "unavailable";
  return undefined;
}

/** The OS call surface as the scope reset sees it. */
export interface NativeCallSurface {
  /** Sign-out: ends every native call, stops ringing, forgets queued actions and disarms. */
  reset(reason: "signed_out"): void;
  /**
   * A denial that keeps the person signed in: stops ringing only. The surface
   * stays armed (later calls still ring) and a call being answered or the
   * active call is left alone (its call room ends LiveKit and Telecom together).
   */
  dismissRinging(reason: NativeDismissReason): void;
}

export interface MirroredCall {
  callId: string;
  companyId: string;
  state: NativeCallState;
}

let surface: NativeCallSurface | undefined;
const calls = new Map<string, MirroredCall>();

/** The platform registers its OS call surface (none on web). */
export function setNativeCallSurface(next: NativeCallSurface | undefined) {
  surface = next;
}

/** The JS-side record of calls the native surface shows (company ids, call ids). */
export const nativeCallMirror = {
  set(call: MirroredCall) {
    calls.set(call.callId, { ...call });
  },
  get(callId: string): MirroredCall | undefined {
    const c = calls.get(callId);
    return c ? { ...c } : undefined;
  },
  delete(callId: string) {
    calls.delete(callId);
  },
  ringing(): MirroredCall[] {
    return [...calls.values()].filter((c) => c.state === "provisional" || c.state === "ringing").map((c) => ({ ...c }));
  },
  size() {
    return calls.size;
  },
};

/**
 * Scope reset (registered as "native_calls"). A company switch keeps native
 * calls: an incoming call belongs to the person across their companies and
 * every answer is re-validated by the server; the active call of the old
 * company already ends through the call room. Logout ends every native call,
 * stops ringing and disarms the surface. A denial (access changed, the person
 * stays signed in) stops ringing, fail closed, but keeps the surface armed and
 * never tears down a call being answered or the active call: the call room
 * owns those and ends LiveKit and Telecom together when their access goes.
 */
export function resetNativeCalls(reason: "logout" | "company_switch" | "denied") {
  if (reason === "company_switch") return;
  if (reason === "logout") {
    calls.clear();
    surface?.reset("signed_out");
    return;
  }
  for (const call of [...calls.values()])
    if (call.state === "provisional" || call.state === "ringing") calls.delete(call.callId);
  surface?.dismissRinging("unavailable");
}
