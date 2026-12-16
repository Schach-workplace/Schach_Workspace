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
  /** T029.02 prejoin: runs before the reservation, so a blocked device never takes it. */
  prejoin(kind: string): Promise<PrejoinResult>;
  /** T028 join on this device (connectNativeCall). */
  connect(companyId: string, deviceId: string, callId: string, kind: string, check: PrejoinResult): Promise<unknown>;
  /** Hands the connection to the call room. */
  setCall(connection: unknown): void;
}

export type AnswerResult = { ok: true } | { ok: false; reason: NativeDismissReason; message: string };

/**
 * Answers from the native surface. Order (fixed): prejoin, then T028's
 * per-user answer reservation (POST /answer with this device), then the join.
 * A blocked prejoin takes no reservation, so the person's other devices keep
 * ringing; a gone invitation is dismissed with its reason.
 */
export async function answerFromNative(ctx: AnswerContext, action: NativeCallAction): Promise<AnswerResult> {
  const { callId, companyId } = action;
  const kind = action.kind ?? "audio";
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
    return fail("failed", e instanceof Error ? e.message : "Workspace could not check the microphone.");
  }
  if (!check.ok) return fail("failed", check.blocking);
  try {
    await ctx.request(`/companies/${encodeURIComponent(companyId)}/calls/${encodeURIComponent(callId)}/answer`, "POST", { deviceId: ctx.deviceId });
  } catch (e) {
    const reason = dismissReasonForAnswerError(e);
    if (reason)
      return fail(
        reason,
        reason === "answered_elsewhere" ? "The call was answered on another device." : "The call is no longer available.",
      );
    return fail("failed", e instanceof Error ? e.message : "Could not answer the call.");
  }
  await ctx.native.markAnswered(callId).catch(() => {});
  try {
    const connection = await ctx.connect(companyId, ctx.deviceId, callId, kind, check);
    nativeCallMirror.set({ callId, companyId, state: "active" });
    ctx.setCall(connection);
    return { ok: true };
  } catch (e) {
    return fail("failed", e instanceof Error ? e.message : "Could not join the call.");
  }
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
