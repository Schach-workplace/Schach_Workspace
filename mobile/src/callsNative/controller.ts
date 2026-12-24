// T030: what the app does for an action on the native call surface. The
// server (T028) decides; the native surface mirrors it. Dependencies are
// injected so the order of requests is testable without a device.
import {
  decideNativeInvitation,
  dismissReasonForAnswerError,
  nativeCallMirror,
  type CallStateView,
  type IncomingInvitation,
  type NativeCallDecision,
  type NativeDismissReason,
} from "../../../shared/communication/nativeCallMirror";
import type { NativeCallAction, SchachNativeCallsModule } from "./bridge";

/** The T029.02 prejoin result (structural, so a later split of callMedia does not matter). */
export interface PrejoinResult {
  ok: boolean;
  blocking: string;
  audioOnly: boolean;
  warning: string;
}

type Request = <T>(path: string, method?: string, body?: unknown) => Promise<T>;

export interface NativeCallContext {
  native: Pick<SchachNativeCallsModule, "confirmIncoming" | "dismissIncoming" | "markAnswered">;
  request: Request;
  userId: string;
  deviceId: string;
  now?: () => number;
  /** The call rings with its names: tell the phone its chat and what a locked phone may show. Never waited for. */
  describe?: (call: IncomingInvitation & { conversationId?: string }) => void;
}

const statusOf = (e: unknown) => (e as { status?: unknown } | null)?.status;
const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;

/** Reads the person's invitation state and mirrors it on the native surface. */
export async function validateNativeCall(ctx: NativeCallContext, action: Pick<NativeCallAction, "callId" | "companyId" | "expiresAt">): Promise<NativeCallDecision> {
  const { callId, companyId } = action;
  const base = `/companies/${encodeURIComponent(companyId)}/calls`;
  const incoming = await ctx
    .request<{ calls: IncomingInvitation[] }>(`${base}/incoming`)
    .then((r) => (Array.isArray(r?.calls) ? r.calls : null))
    .catch(() => null);
  let state: CallStateView | "gone" | null = null;
  if (!incoming?.some((c) => c.id === callId)) {
    state = await ctx.request<CallStateView>(`${base}/${encodeURIComponent(callId)}`).catch((e) => {
      const status = statusOf(e);
      // 404: no such call for this person now (removed, banned, other company).
      return status === 404 || status === 410 || status === 401 || status === 403 || codeOf(e) === "call_ended" ? ("gone" as const) : null;
    });
  }
  const decision = decideNativeInvitation({
    callId,
    userId: ctx.userId,
    deviceId: ctx.deviceId,
    incoming,
    state,
    now: (ctx.now ?? Date.now)(),
    expiresAt: action.expiresAt,
  });
  await applyDecision(ctx, action, decision);
  const listed = incoming?.find((c) => c.id === callId);
  if (decision.type === "ring" && listed) ctx.describe?.(listed);
  return decision;
}

async function applyDecision(ctx: NativeCallContext, action: Pick<NativeCallAction, "callId" | "companyId">, decision: NativeCallDecision) {
  const known = nativeCallMirror.get(action.callId);
  switch (decision.type) {
    case "ring": {
      // Never move a call this device is answering back to ringing.
      if (known && (known.state === "answering" || known.state === "active")) return;
      const ringing = await ctx.native
        .confirmIncoming(action.callId, decision.display.callerName, decision.display.conversationName ?? "", decision.display.kind)
        .catch(() => false);
      if (ringing) nativeCallMirror.set({ callId: action.callId, companyId: action.companyId, state: "ringing" });
      else nativeCallMirror.delete(action.callId);
      return;
    }
    case "dismiss":
      // A call this device is connecting is ended by the call room, not here.
      if (known?.state === "active") return;
      nativeCallMirror.delete(action.callId);
      await ctx.native.dismissIncoming(action.callId, decision.reason).catch(() => {});
      return;
    case "answered_here":
    case "retry":
      return;
  }
}

export interface AnswerContext extends NativeCallContext {
  /** callState: the answer goes on only while the native call is still being answered. */
  native: NativeCallContext["native"] & Pick<SchachNativeCallsModule, "callState">;
  /** T029.02 prejoin: runs before the reservation, so a blocked device never takes it. */
  prejoin(kind: string): Promise<PrejoinResult>;
  /** T028 join on this device (connectNativeCall), with the prejoin already run (never again). */
  connect(companyId: string, deviceId: string, callId: string, kind: string, check: PrejoinResult): Promise<unknown>;
  /** Hands the connection to the call room. */
  setCall(connection: unknown): void;
}

export type AnswerResult = { ok: true } | { ok: false; reason: NativeDismissReason; message: string };

/** The reservation /answer returned (T028 participant view of this device). */
interface AnswerReply {
  participant?: { reservationId?: string; deviceId?: string };
}

/**
 * Answers from the native surface. Order (fixed): prejoin, then T028's
 * per-user answer reservation (POST /answer with this device), then the join.
 * A blocked prejoin takes no reservation, so the person's other devices keep
 * ringing; a gone invitation is dismissed with its reason. An answer whose
 * outcome is unknown (cancelled or lost on the way) is resolved by reading
 * the call: the join continues only if the reservation is this device's. A
 * join that fails after the reservation releases it (reported as left), so
 * the person is not held as "answered" on a device that never joined.
 * The native call must still be "answering" before /answer (a stale queued
 * answer after the native timeout takes nothing) and after it (a call the
 * native timeout dismissed meanwhile gives the reservation back).
 */
export async function answerFromNative(ctx: AnswerContext, action: NativeCallAction): Promise<AnswerResult> {
  const { callId, companyId } = action;
  const kind = action.kind === "video" ? "video" : "audio";
  const base = `/companies/${encodeURIComponent(companyId)}/calls/${encodeURIComponent(callId)}`;
  const nativeState = () => ctx.native.callState(callId).catch(() => "");
  const late = async (): Promise<AnswerResult> => {
    nativeCallMirror.delete(callId);
    await ctx.native.dismissIncoming(callId, "failed").catch(() => {});
    return { ok: false, reason: "failed", message: "The call was not answered in time." };
  };
  const before = await nativeState();
  // Already joined (the same answer delivered twice): nothing to do.
  if (before === "active") return { ok: true };
  if (before !== "answering") return late();
  nativeCallMirror.set({ callId, companyId, state: "answering" });
  const fail = async (reason: NativeDismissReason, message: string): Promise<AnswerResult> => {
    nativeCallMirror.delete(callId);
    await ctx.native.dismissIncoming(callId, reason).catch(() => {});
    return { ok: false, reason, message };
  };
  let check: PrejoinResult;
  try {
    check = await ctx.prejoin(kind);
  } catch (e) {
    return fail("failed", e instanceof Error ? e.message : "Workplace could not check the microphone.");
  }
  if (!check.ok) return fail("failed", check.blocking);
  let reservationId = "";
  try {
    const reply = await ctx.request<AnswerReply>(`${base}/answer`, "POST", { deviceId: ctx.deviceId, lifecycleReports: true });
    reservationId = reply?.participant?.reservationId ?? "";
  } catch (e) {
    const reason = dismissReasonForAnswerError(e);
    if (reason)
      return fail(
        reason,
        reason === "answered_elsewhere" ? "The call was answered on another device." : "The call is no longer available.",
      );
    // Unknown outcome (cancelled, network, server error): ask the server.
    const state = await ctx.request<CallStateView>(base).catch((err) => (dismissReasonForAnswerError(err) ? ("gone" as const) : null));
    const decision = decideNativeInvitation({ callId, userId: ctx.userId, deviceId: ctx.deviceId, incoming: null, state, now: (ctx.now ?? Date.now)() });
    if (decision.type === "dismiss") return fail(decision.reason, "The call is no longer available.");
    if (decision.type !== "answered_here") return fail("failed", e instanceof Error ? e.message : "Could not answer the call.");
    const mine = state && state !== "gone" ? state.participants.find((p) => p.userId === ctx.userId) : undefined;
    reservationId = (mine as { reservationId?: string } | undefined)?.reservationId ?? "";
  }
  // The native timeout (or a dismissal) ended the call while /answer was in
  // flight: give the reservation back instead of joining a call nobody sees.
  if ((await nativeState()) !== "answering") {
    await releaseReservation(ctx, base, reservationId);
    return late();
  }
  await ctx.native.markAnswered(callId).catch(() => {});
  try {
    const connection = await ctx.connect(companyId, ctx.deviceId, callId, kind, check);
    nativeCallMirror.set({ callId, companyId, state: "active" });
    ctx.setCall(connection);
    return { ok: true };
  } catch (e) {
    await releaseReservation(ctx, base, reservationId);
    return fail("failed", e instanceof Error ? e.message : "Could not join the call.");
  }
}

/** Gives the reservation back after a failed join (first report of the reservation). */
async function releaseReservation(ctx: NativeCallContext, base: string, reservationId: string) {
  if (!reservationId) return;
  await ctx
    .request(`${base}/participant`, "POST", { deviceId: ctx.deviceId, reservationId, seq: 1, event: "left", reason: "error" })
    .catch(() => {});
}

/** Declines from the native surface (T028 /decline); the ring already stopped. */
export async function declineFromNative(ctx: NativeCallContext, action: NativeCallAction) {
  nativeCallMirror.delete(action.callId);
  await ctx.native.dismissIncoming(action.callId, "declined").catch(() => {});
  try {
    await ctx.request(`/companies/${encodeURIComponent(action.companyId)}/calls/${encodeURIComponent(action.callId)}/decline`, "POST");
    return true;
  } catch (e) {
    // Gone already (answered elsewhere, ended): nothing left to decline.
    return !!dismissReasonForAnswerError(e);
  }
}
