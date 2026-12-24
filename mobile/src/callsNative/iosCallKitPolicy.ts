// T031: the pure decisions of the iOS CallKit integration. No React, no
// native module: everything here is unit-tested.
//
// Report-then-revalidate (T031.02): the native side reports every VoIP ring to
// CallKit at once (iOS 13+ requires it); this module decides, from T028's call
// state, whether the call must keep ringing or end, and with which
// CXCallEndedReason.

/** CXCallEndedReason raw values (CallKit); the Swift side uses the same. */
export const CX_ENDED = {
  failed: 1,
  remoteEnded: 2,
  unanswered: 3,
  answeredElsewhere: 4,
  declinedElsewhere: 5,
} as const;
export type CxEndedReason = (typeof CX_ENDED)[keyof typeof CX_ENDED];

/** How often a ringing call is revalidated while it rings. */
export const CALLKIT_REVALIDATE_MS = 4000;

/** Shown when there is no name (the same words as in SchachCallKitController.swift). */
export const GENERAL_CALL_NAME = "Workplace call";
/**
 * The iPhone may be locked while it rings, and the app does not know here
 * whether this phone may show names of groups. The VoIP push brings the name
 * that is allowed (backend voipGroupName), so a ring that the app finds first
 * has these words.
 */
export const GENERAL_GROUP_NAME = "Group call";

const ID = /^[A-Za-z0-9_-]{1,100}$/;

export interface CallKitInvitation {
  callId: string;
  companyId: string;
  conversationId: string;
  /** The device registration the VoIP push was addressed to. */
  deviceId: string;
  kind: "audio" | "video";
  callerName: string;
  /** What the iPhone shows for a group call; absent between two people. */
  groupName?: string;
  /** Ring expiry, unix milliseconds. */
  expiresAt: number;
}

/** The invitation the native side reported, or null when it is unusable. */
export function parseInvitation(raw: unknown): CallKitInvitation | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const id = (key: string) => (typeof v[key] === "string" && ID.test(v[key] as string) ? (v[key] as string) : "");
  const callId = id("callId");
  const companyId = id("companyId");
  const deviceId = id("deviceId");
  const expiresAt = typeof v.expiresAt === "number" && Number.isFinite(v.expiresAt) ? v.expiresAt : 0;
  if (!callId || !companyId || !deviceId || expiresAt <= 0) return null;
  const name = (key: string) => (typeof v[key] === "string" ? v[key].trim().slice(0, 64) : "");
  const groupName = name("groupName");
  return {
    callId,
    companyId,
    conversationId: id("conversationId"),
    deviceId,
    kind: v.kind === "video" ? "video" : "audio",
    callerName: name("callerName") || GENERAL_CALL_NAME,
    ...(groupName ? { groupName } : {}),
    expiresAt,
  };
}

/** Server cancel reasons (VoIP "cancel" push) to CallKit end reasons. */
export function cancelEndReason(reason: unknown): CxEndedReason {
  if (reason === "answered_elsewhere" || reason === CX_ENDED.answeredElsewhere) return CX_ENDED.answeredElsewhere;
  if (reason === "declined_elsewhere" || reason === CX_ENDED.declinedElsewhere) return CX_ENDED.declinedElsewhere;
  return CX_ENDED.remoteEnded;
}

export type Revalidation =
  | { action: "keep" }
  | { action: "retry" }
  | { action: "end"; reason: CxEndedReason; why: string };

/** T028 GET /calls/{call} answer (only the fields used here). */
export interface CallView {
  call?: { id?: string; phase?: string; state?: string; endReason?: string };
  participants?: Array<Record<string, unknown>>;
}

const ANSWERED = ["accepted", "admitted", "connecting", "media_active", "reconnecting"];

/** The phase of a call view, derived like shared callLifecycle for old rows. */
function phaseOf(call: CallView["call"]) {
  if (call?.phase) return call.phase;
  if (call?.state === "ended") return "ended";
  if (call?.state === "missed") return "missed";
  return "ringing";
}

/**
 * Decides from the server's call view whether this device keeps ringing.
 * The caller's own participant row is the one carrying `deviceId` (T028 only
 * shows device and reservation ids to their owner).
 */
export function decideFromCallView(view: CallView, deviceId: string, now: number, expiresAt: number): Revalidation {
  const phase = phaseOf(view.call);
  const self = (view.participants ?? []).find((p) => "deviceId" in p);
  const state = typeof self?.state === "string" ? self.state : "";
  const selfDevice = typeof self?.deviceId === "string" ? self.deviceId : "";
  if (["ended", "cancelled", "failed", "missed", "declined"].includes(phase)) {
    if (phase === "missed") return { action: "end", reason: CX_ENDED.unanswered, why: "missed" };
    if (phase === "declined" && state === "declined") return { action: "end", reason: CX_ENDED.declinedElsewhere, why: "declined" };
    return { action: "end", reason: CX_ENDED.remoteEnded, why: phase };
  }
  if (ANSWERED.includes(state)) {
    return selfDevice === deviceId ? { action: "keep" } : { action: "end", reason: CX_ENDED.answeredElsewhere, why: "answered_elsewhere" };
  }
  if (state === "declined") return { action: "end", reason: CX_ENDED.declinedElsewhere, why: "declined" };
  if (state === "missed") return { action: "end", reason: CX_ENDED.unanswered, why: "missed" };
  if (state === "left" || state === "kicked") return { action: "end", reason: CX_ENDED.remoteEnded, why: state };
  if (now >= expiresAt) return { action: "end", reason: CX_ENDED.unanswered, why: "expired" };
  return { action: "keep" };
}

function errorFacts(error: unknown) {
  const { code, status } = (error ?? {}) as { code?: unknown; status?: unknown };
  return { code: typeof code === "string" ? code : "", status: typeof status === "number" ? status : 0 };
}

/** A failed revalidation: end when the answer is final, retry otherwise. */
export function decideFromError(error: unknown): Revalidation {
  const { code, status } = errorFacts(error);
  if (status === 401) return { action: "end", reason: CX_ENDED.failed, why: "signed_out" };
  if (code === "call_expired") return { action: "end", reason: CX_ENDED.unanswered, why: "expired" };
  if (code === "call_ended" || status === 410) return { action: "end", reason: CX_ENDED.remoteEnded, why: "ended" };
  if (status === 403 || status === 404) return { action: "end", reason: CX_ENDED.remoteEnded, why: "no_access" };
  return { action: "retry" };
}

/**
 * The request's effect on the server is unknown: it was cancelled, timed out
 * or lost the network (client.requestCallKit rejects those with status 0).
 */
export function outcomeUnknown(error: unknown) {
  const { status, code } = errorFacts(error);
  // The account changed meanwhile: the old session's outcome is not re-read
  // under the new account (T028's reservation window releases it).
  return status === 0 && code !== "account_changed";
}

/**
 * The reservation this device holds for the call, from T028's call view, or
 * "" when it holds none (or the view carries no reservation id). Used when an /answer was sent but its answer was
 * lost: the device continues only if its reservation is in place.
 */
export function reservationHeld(view: CallView, deviceId: string) {
  const phase = phaseOf(view.call);
  if (["ended", "cancelled", "failed", "missed", "declined"].includes(phase)) return "";
  const self = (view.participants ?? []).find((p) => "deviceId" in p);
  if (!self || self.deviceId !== deviceId || !ANSWERED.includes(String(self.state ?? ""))) return "";
  // Without a reservation id the device cannot report or release the call:
  // treat it as not held.
  return typeof self.reservationId === "string" ? self.reservationId : "";
}

/** Why T028's answer reservation was refused, as a CallKit end reason. */
export function answerFailureReason(error: unknown): CxEndedReason {
  const { code, status } = errorFacts(error);
  if (code === "answered_elsewhere") return CX_ENDED.answeredElsewhere;
  if (code === "call_expired") return CX_ENDED.unanswered;
  if (code === "call_ended" || status === 410 || status === 403 || status === 404) return CX_ENDED.remoteEnded;
  return CX_ENDED.failed;
}

export const SIGN_IN_TO_ANSWER = "Sign in to Workplace to answer calls.";

/** The explanation shown in the app afterwards (no content, caller name only). */
export function answerFailureMessage(error: unknown, callerName: string) {
  const { code, status } = errorFacts(error);
  if (code === "answered_elsewhere") return `The call from ${callerName} was answered on another device.`;
  if (code === "call_expired" || code === "call_ended" || status === 410) return `The call from ${callerName} has ended.`;
  if (status === 404 || status === 403) return `The call from ${callerName} is no longer available.`;
  if (status === 401) return SIGN_IN_TO_ANSWER;
  // The words of fetch ("Network request failed") help nobody.
  if (error instanceof TypeError || ((error as { status?: unknown } | null)?.status === 0 && code !== "account_changed"))
    return `The call from ${callerName} could not connect. Check your internet and call back.`;
  return error instanceof Error && error.message ? error.message : `The call from ${callerName} could not connect.`;
}
